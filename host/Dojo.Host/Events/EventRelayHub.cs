using System.Collections.Concurrent;
using System.Threading.Channels;

namespace Dojo.Host.Events;

public sealed record ServerEventNotification(
    string Title,
    string? Detail,
    string Severity,
    ServerNavIntent? ActionIntent = null);

public sealed record ServerNavIntent(
    string Target,
    string? Id = null,
    string? ModuleId = null,
    string? Path = null);

public sealed record ServerEventEnvelope(
    string Type,
    string SourceModule,
    object Payload,
    string? CorrelationId = null,
    ServerEventNotification? Notification = null);

/// <summary>
/// Thread-safe server-to-browser event relay fanning out asynchronous backend events (Gate decisions, check updates,
/// run transitions) over Server-Sent Events (`/api/events`) into each connected browser's in-app event bus.
/// </summary>
public sealed class EventRelayHub
{
    private readonly ConcurrentDictionary<Guid, Channel<ServerEventEnvelope>> _subscribers = new();

    public (Guid SubscriptionId, ChannelReader<ServerEventEnvelope> Reader) Subscribe()
    {
        var id = Guid.NewGuid();
        var channel = Channel.CreateBounded<ServerEventEnvelope>(new BoundedChannelOptions(128)
        {
            FullMode = BoundedChannelFullMode.DropOldest,
            SingleReader = true,
            SingleWriter = false,
        });
        _subscribers[id] = channel;
        return (id, channel.Reader);
    }

    public void Unsubscribe(Guid subscriptionId)
    {
        if (_subscribers.TryRemove(subscriptionId, out var channel))
            channel.Writer.TryComplete();
    }

    public void Publish(ServerEventEnvelope envelope)
    {
        foreach (var (_, channel) in _subscribers)
        {
            channel.Writer.TryWrite(envelope);
        }
    }
}
