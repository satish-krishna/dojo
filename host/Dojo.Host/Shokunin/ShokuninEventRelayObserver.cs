using Dojo.Host.Events;
using Microsoft.Extensions.DependencyInjection;
using Shokunin.Statecharts.Durable;
using Shokunin.Statecharts.Runtime;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Relays Shokunin entity creations and durable statechart transitions onto Dojo's SSE <see cref="EventRelayHub"/>
/// so connected shell modules (`/entities`, `/runs`, notifications flyout) update in real time.
/// Skips internal <c>dojo-gate-submission</c> entities because <c>GateService</c> already publishes canonical
/// white-labelled <c>gate.*</c> events.
/// </summary>
public sealed class ShokuninEventRelayObserver(
    IServiceScopeFactory scopeFactory,
    EventRelayHub eventRelay) : IEntityTransitionObserver
{
    public Task OnEntityCreated(string entityId)
    {
        using var scope = scopeFactory.CreateScope();
        var store = scope.ServiceProvider.GetRequiredService<IEntityStore>();
        var entity = store.Load(entityId);
        if (entity is null || string.Equals(entity.EntityType, ShokuninGateStore.GateEntityType, StringComparison.Ordinal))
        {
            return Task.CompletedTask;
        }

        eventRelay.Publish(new ServerEventEnvelope(
            Type: "entity.created",
            SourceModule: "entities",
            Payload: new
            {
                entityId = entity.Id,
                entityType = entity.EntityType,
                state = entity.State,
                status = entity.Status.ToString(),
                parentId = entity.ParentId,
            }));

        return Task.CompletedTask;
    }

    public Task OnEntityChanged(string entityId, DispatchOutcome outcome)
    {
        if (outcome is not DispatchOutcome.Transitioned)
        {
            return Task.CompletedTask;
        }

        using var scope = scopeFactory.CreateScope();
        var store = scope.ServiceProvider.GetRequiredService<IEntityStore>();
        var entity = store.Load(entityId);
        if (entity is null || string.Equals(entity.EntityType, ShokuninGateStore.GateEntityType, StringComparison.Ordinal))
        {
            return Task.CompletedTask;
        }

        eventRelay.Publish(new ServerEventEnvelope(
            Type: "run.status.changed",
            SourceModule: "runs",
            Payload: new
            {
                entityId = entity.Id,
                entityType = entity.EntityType,
                state = entity.State,
                status = entity.Status.ToString(),
                seq = entity.Seq,
            }));

        return Task.CompletedTask;
    }
}
