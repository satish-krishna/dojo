using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;
using Dojo.Host.Events;
using Kata.Workflows;

namespace Dojo.Host.AgentRuns;

/// <summary>Where a run is, in the run screens' words (<c>@satish-krishna/kata-runner</c>'s <c>RunState</c>).</summary>
public static class AgentRunStates
{
    public const string Running = "running";
    public const string Awaiting = "awaiting";
    public const string Success = "success";
    public const string Warning = "warning";
    public const string Error = "error";
}

/// <summary>One run as the run list shows it. <c>Spec</c> is the Kata run-spec it started with, in Kata's own shape.</summary>
public sealed record AgentRunInfo(
    string Id,
    string Name,
    JsonObject? Spec,
    DateTimeOffset StartedAt,
    string? StartedBy,
    string State,
    int? ExitCode);

/// <summary>
/// The Kata runs this host started, live and finished, in memory. Each run's events are kept from its first one, so a
/// screen opened late (or reopened) replays the whole run before it follows the live ones; a run's events are read
/// once from <see cref="IKataRun.ReadEventsAsync"/> by a pump this table owns, never by a request.
/// </summary>
/// <remarks>
/// Only <c>agent-runs.run.updated</c> summaries reach the shell-wide relay (<c>/api/events</c>), with a waiting
/// notification when a run pauses on a person. The events themselves go to the run's own stream, because the relay
/// drops the oldest message for a slow reader, and a run's transcript must not lose a line.
/// </remarks>
public sealed class AgentRunTable(IKataRunner runner, EventRelayHub relay, ILogger<AgentRunTable> logger) : IAsyncDisposable
{
    public const string ModuleId = "agent-runs";

    private readonly ConcurrentDictionary<string, AgentRun> _runs = new(StringComparer.Ordinal);

    public IReadOnlyList<AgentRunInfo> List() =>
        _runs.Values.Select(r => r.Info()).OrderByDescending(r => r.StartedAt).ToList();

    public AgentRun? Find(string runId) => _runs.TryGetValue(runId, out var run) ? run : null;

    /// <summary>Starts <c>kata run</c> for the spec and begins reading its events. Throws <see cref="KataRunStartException"/>.</summary>
    public async Task<AgentRunInfo> StartAsync(KataRunSpec spec, JsonObject specJson, string? startedBy, CancellationToken ct)
    {
        var id = Guid.NewGuid().ToString("N")[..12];
        var name = string.IsNullOrWhiteSpace(spec.Name) ? $"run-{id}" : spec.Name;
        var kataRun = await runner.StartAsync(new KataRunRequest(spec, id), ct);
        var run = new AgentRun(id, name, specJson, DateTimeOffset.UtcNow, startedBy, kataRun);
        _runs[id] = run;
        Publish(run, notify: null);
        _ = Task.Run(() => PumpAsync(run));
        return run.Info();
    }

    private async Task PumpAsync(AgentRun run)
    {
        try
        {
            await foreach (var ev in run.Kata.ReadEventsAsync())
            {
                var before = run.State;
                run.Append(ev);
                if (run.State != before)
                {
                    Publish(run, run.State == AgentRunStates.Awaiting ? ev.Type : null);
                }
            }
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "Reading the events of run {RunId} failed", run.Id);
        }

        var outcome = await run.Kata.Completion;
        run.End(outcome);
        Publish(run, notify: null);
        await run.Kata.DisposeAsync();
    }

    private void Publish(AgentRun run, string? notify)
    {
        var info = run.Info();
        ServerEventNotification? notification = notify is null
            ? null
            : new ServerEventNotification(
                Title: notify == "ask.requested" ? "A run is waiting for an answer" : "A run is waiting for a permission decision",
                Detail: info.Name,
                Severity: "waiting",
                ActionIntent: new ServerNavIntent("module", ModuleId: ModuleId, Path: info.Id));
        relay.Publish(new ServerEventEnvelope(
            Type: "agent-runs.run.updated",
            SourceModule: ModuleId,
            Payload: new { runId = info.Id, state = info.State, exitCode = info.ExitCode },
            CorrelationId: info.Id,
            Notification: notification));
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var run in _runs.Values.Where(r => r.IsLive))
        {
            try
            {
                await run.Kata.CancelAsync(TimeSpan.FromSeconds(5));
            }
            catch (Exception e)
            {
                logger.LogWarning(e, "Cancelling run {RunId} on shutdown failed", run.Id);
            }
        }
    }
}

/// <summary>One run: its engine handle, its events so far, and the readers following it.</summary>
public sealed class AgentRun(string id, string name, JsonObject spec, DateTimeOffset startedAt, string? startedBy, IKataRun kata)
{
    private readonly object _gate = new();
    private readonly List<string> _events = [];
    private readonly List<Channel<string>> _followers = [];
    private readonly HashSet<string> _pending = new(StringComparer.Ordinal);
    private string _state = AgentRunStates.Running;
    private int? _exitCode;
    private bool _ended;

    public string Id { get; } = id;
    public IKataRun Kata { get; } = kata;

    public string State
    {
        get { lock (_gate) return _state; }
    }

    public bool IsLive
    {
        get { lock (_gate) return !_ended; }
    }

    /// <summary>
    /// True until the run's terminal event arrives: after it the engine reads no more control lines, even though its
    /// process may take a moment longer to exit.
    /// </summary>
    public bool TakesControl
    {
        get { lock (_gate) return !_ended && _state is AgentRunStates.Running or AgentRunStates.Awaiting; }
    }

    public AgentRunInfo Info()
    {
        lock (_gate)
        {
            return new AgentRunInfo(Id, name, spec.DeepClone().AsObject(), startedAt, startedBy, _state, _exitCode);
        }
    }

    /// <summary>
    /// The events so far and a reader for the rest, taken under one lock so no event falls between them. The reader
    /// completes when the run ends.
    /// </summary>
    public (IReadOnlyList<string> Past, ChannelReader<string>? Live) Follow()
    {
        lock (_gate)
        {
            var past = _events.ToList();
            if (_ended)
            {
                return (past, null);
            }

            var channel = Channel.CreateUnbounded<string>(new UnboundedChannelOptions { SingleReader = true, SingleWriter = true });
            _followers.Add(channel);
            return (past, channel.Reader);
        }
    }

    public void Unfollow(ChannelReader<string> reader)
    {
        lock (_gate)
        {
            _followers.RemoveAll(c => c.Reader == reader);
        }
    }

    internal void Append(KataEvent ev)
    {
        lock (_gate)
        {
            _events.Add(ev.RawJson);
            switch (ev.Type)
            {
                case "ask.requested":
                case "permission.requested":
                    if (ReadId(ev) is { } opened)
                    {
                        _pending.Add(opened);
                    }

                    break;
                case "ask.answered":
                case "permission.decided":
                    if (ReadId(ev) is { } settled)
                    {
                        _pending.Remove(settled);
                    }

                    break;
                case "run.completed":
                    _state = ev.Data["is_error"]?.GetValue<bool>() == true ? AgentRunStates.Error : AgentRunStates.Success;
                    _exitCode = ReadInt(ev, "exit_code");
                    break;
                case "run.error":
                    _state = AgentRunStates.Error;
                    _exitCode = ReadInt(ev, "exit_code");
                    break;
                case "run.cancelled":
                    _state = AgentRunStates.Warning;
                    _exitCode = ReadInt(ev, "exit_code");
                    break;
            }

            if (!ev.IsTerminal)
            {
                _state = _pending.Count > 0 ? AgentRunStates.Awaiting : AgentRunStates.Running;
            }

            foreach (var follower in _followers)
            {
                follower.Writer.TryWrite(ev.RawJson);
            }
        }
    }

    internal void End(KataOutcome outcome)
    {
        lock (_gate)
        {
            if (_state is AgentRunStates.Running or AgentRunStates.Awaiting)
            {
                // The engine exited without a terminal event (killed, or its output cut short).
                _state = outcome.Exit == KataExitStatus.Completed && !outcome.IsError ? AgentRunStates.Success : AgentRunStates.Error;
            }

            _exitCode ??= outcome.ExitCode;
            _pending.Clear();
            _ended = true;
            foreach (var follower in _followers)
            {
                follower.Writer.TryComplete();
            }

            _followers.Clear();
        }
    }

    private static string? ReadId(KataEvent ev) =>
        ev.Data["id"] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    private static int? ReadInt(KataEvent ev, string name)
    {
        try
        {
            return ev.Data[name] is JsonValue v && v.TryGetValue<int>(out var i) ? i : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
