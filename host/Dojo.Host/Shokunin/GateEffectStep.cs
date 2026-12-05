using System.Text.Json.Nodes;
using Dojo.Host.Gate;
using Shokunin.Workflows.Metadata;
using Shokunin.Workflows.Steps;
using WorkflowCore.Interface;

namespace Dojo.Host.Shokunin;

/// <summary>What the effect activity is started with: the Gate item's id (the activity seed's <c>entityId</c>).</summary>
public sealed class GateEffectStepInput
{
    public string EntityId { get; set; } = "";
}

/// <summary>What the activity hands back to the statechart: the event to send and the effect it records.</summary>
public sealed class GateEffectStepOutput
{
    public string Event { get; set; } = GateLifecycle.EffectAppliedEvent;

    public JsonObject? Payload { get; set; }
}

/// <summary>
/// The one step of the <c>dojo-gate-apply-effect</c> activity: delivers an approved change through
/// <see cref="GateEffectExecutor"/>. It reads the item from the store rather than trusting its input, and does nothing
/// unless the item is a Gate item in <c>applying</c> with an approval, so starting it any other way delivers nothing.
/// A failed delivery throws, so the workflow's bounded retry policy decides when to try again and when to give up.
/// </summary>
public sealed class GateEffectStep(ShokuninGateStore gate, GateEffectExecutor effects)
    : SchemaStep<GateEffectStepInput, GateEffectStepOutput>, IStepMetadata
{
    public static StepMetadata Metadata { get; } = new(
        DisplayName: "Apply approved change",
        Description: "Platform step: delivers a change the person approved in the Gate to the module that owns it.",
        Category: "Platform");

    protected override async Task<GateEffectStepOutput> Execute(GateEffectStepInput input, IStepExecutionContext ctx)
    {
        var payload = gate.EffectPayloadFor(input.EntityId)
            ?? throw new InvalidOperationException($"'{input.EntityId}' is not an approved Gate item waiting for its change.");

        var result = await effects.ExecuteAsync(payload, ctx.CancellationToken);
        if (!result.Dispatched && !result.NoTarget)
        {
            throw new InvalidOperationException(result.Error ?? "The module did not accept the change.");
        }

        return new GateEffectStepOutput
        {
            Payload = new JsonObject
            {
                ["effect"] = new JsonObject
                {
                    ["target"] = result.Target,
                    ["dispatched"] = result.Dispatched,
                    ["at"] = DateTimeOffset.UtcNow.ToString("O"),
                },
            },
        };
    }
}
