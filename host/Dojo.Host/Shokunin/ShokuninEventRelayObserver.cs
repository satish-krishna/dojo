using Dojo.Host.Events;
using Dojo.Host.Gate;
using Microsoft.Extensions.DependencyInjection;
using Shokunin.Statecharts.Durable;
using Shokunin.Statecharts.Runtime;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Relays Shokunin entity creations and durable statechart transitions onto Dojo's SSE <see cref="EventRelayHub"/>
/// so connected shell modules (`/entities`, `/runs`, notifications flyout) update in real time.
/// Gate items are not relayed as entities: <c>GateService</c> publishes the canonical white-labelled <c>gate.*</c> events,
/// and this observer adds the one it cannot, the outcome of an approved change applied in the background.
/// </summary>
public sealed class ShokuninEventRelayObserver(
    IServiceScopeFactory scopeFactory,
    IServiceProvider services,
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
        if (entity is null)
        {
            return Task.CompletedTask;
        }

        if (ShokuninGateStore.IsGateEntity(entity))
        {
            if (entity.State is GateLifecycle.Applied or GateLifecycle.EffectFailed &&
                services.GetRequiredService<ShokuninGateStore>().Find(entityId) is { } record)
            {
                services.GetRequiredService<GateService>().PublishEffectOutcome(record);
            }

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
