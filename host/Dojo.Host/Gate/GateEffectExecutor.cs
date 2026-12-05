using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Gate;

/// <summary>The outcome of one attempt to deliver an approved change to the module that owns it.</summary>
public sealed record GateEffectResult(string? Target, bool Dispatched, string? Error)
{
    /// <summary>No module takes effects for this proposal, so approving it is the whole change.</summary>
    public bool NoTarget => Target is null;
}

/// <summary>
/// Delivers an approved change to the module that owns it: an in-process handler registered by a built-in module, or a
/// signed HTTP callback to an external module backend. It runs inside the Gate's <c>applying</c> state, so the store (the
/// statechart's activity, or the in-memory store) decides when and how often; this class only makes one attempt. The last
/// error of each item is kept in memory so the inbox can say why an effect failed.
/// </summary>
public sealed class GateEffectExecutor(
    IOptions<DojoHostOptions> hostOptions,
    IHttpClientFactory httpClientFactory,
    ILogger<GateEffectExecutor> logger)
{
    private readonly ConcurrentDictionary<string, Func<GateEffectCallbackPayload, CancellationToken, Task<bool>>> _inProcessHandlers = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, string> _lastErrors = new(StringComparer.Ordinal);

    public void RegisterInProcessHandler(
        string moduleId,
        Func<GateEffectCallbackPayload, CancellationToken, Task<bool>> handler)
    {
        _inProcessHandlers[moduleId] = handler;
    }

    /// <summary>The last error an effect attempt hit for an item, if its most recent attempt failed.</summary>
    public string? LastError(string gateItemId) => _lastErrors.TryGetValue(gateItemId, out var error) ? error : null;

    public async Task<GateEffectResult> ExecuteAsync(GateEffectCallbackPayload payload, CancellationToken cancellationToken)
    {
        string? target = null;
        try
        {
            bool dispatched;
            if (hostOptions.Value.ModuleBackends.TryGetValue(payload.ModuleId, out var backend) &&
                !string.IsNullOrWhiteSpace(backend.EffectCallbackUrl))
            {
                target = backend.EffectCallbackUrl;
                dispatched = await DispatchSignedAsync(backend, payload, cancellationToken);
            }
            else if (_inProcessHandlers.TryGetValue(payload.ModuleId, out var handler))
            {
                target = $"in-process:{payload.ModuleId}";
                dispatched = await handler(payload, cancellationToken);
            }
            else
            {
                _lastErrors.TryRemove(payload.GateItemId, out _);
                return new GateEffectResult(null, false, null);
            }

            if (dispatched)
            {
                _lastErrors.TryRemove(payload.GateItemId, out _);
                return new GateEffectResult(target, true, null);
            }

            return Failed(payload.GateItemId, target, "The module did not accept the change.");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Effect for Gate item {GateItemId} failed at {Target}.", payload.GateItemId, target);
            return Failed(payload.GateItemId, target, ex.Message);
        }
    }

    public static string ComputeSignature(string secret, string body)
    {
        var key = Encoding.UTF8.GetBytes(secret);
        var data = Encoding.UTF8.GetBytes(body);
        var hash = HMACSHA256.HashData(key, data);
        return $"sha256={Convert.ToHexStringLower(hash)}";
    }

    private GateEffectResult Failed(string gateItemId, string? target, string error)
    {
        _lastErrors[gateItemId] = error;
        return new GateEffectResult(target, false, error);
    }

    private async Task<bool> DispatchSignedAsync(
        ModuleBackendOptions backend,
        GateEffectCallbackPayload payload,
        CancellationToken cancellationToken)
    {
        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var message = new HttpRequestMessage(HttpMethod.Post, backend.EffectCallbackUrl)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
        message.Headers.Add("X-Dojo-Gate-Item-Id", payload.GateItemId);
        message.Headers.Add("X-Dojo-Audit-Id", payload.AuditId);
        if (!string.IsNullOrWhiteSpace(backend.EffectSigningSecret))
        {
            message.Headers.Add("X-Dojo-Signature-256", ComputeSignature(backend.EffectSigningSecret, json));
        }

        var client = httpClientFactory.CreateClient("GateEffectCallback");
        using var response = await client.SendAsync(message, cancellationToken);
        return response.IsSuccessStatusCode;
    }

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
}
