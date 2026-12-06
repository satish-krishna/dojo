namespace Dojo.Host.Gate;

/// <summary>
/// The commands a Gate item accepts. Approve, decline, reject, reopen and retry belong to the person; withdraw and revise
/// belong to the submitter (or the person).
/// </summary>
public enum GateCommand
{
    Approve,
    Decline,
    Reject,
    Reopen,
    Withdraw,
    RetryEffect,
    Revise,
}

/// <summary>
/// The Gate's lifecycle (version 2 of the <c>dojo-gate-submission</c> statechart) as plain data, shared by every store so
/// they refuse the same moves with the same words. The statechart is the authority on the durable store; this table gives
/// callers a clear refusal before an event is sent, and drives the in-memory store.
/// </summary>
public static class GateLifecycle
{
    public const string AwaitingApproval = "awaiting_approval";
    public const string Applying = "applying";
    public const string Applied = "applied";
    public const string Declined = "declined";
    public const string Rejected = "rejected";
    public const string Withdrawn = "withdrawn";
    public const string EffectFailed = "effect_failed";

    /// <summary>Version 1 items keep their own final state until they finish.</summary>
    public const string LegacyApproved = "approved";

    public const string EffectAppliedEvent = "gate.effect.applied";

    /// <summary>The statechart event a command sends.</summary>
    public static string EventName(GateCommand command) => command switch
    {
        GateCommand.Approve => "gate.approve",
        GateCommand.Decline => "gate.decline",
        GateCommand.Reject => "gate.reject",
        GateCommand.Reopen => "gate.reopen",
        GateCommand.Withdraw => "gate.withdraw",
        GateCommand.RetryEffect => "gate.retry_effect",
        GateCommand.Revise => "gate.revise",
        _ => throw new ArgumentOutOfRangeException(nameof(command)),
    };

    /// <summary>The states a command may be sent from.</summary>
    public static IReadOnlyList<string> AllowedFrom(GateCommand command) => command switch
    {
        GateCommand.Approve or GateCommand.Decline or GateCommand.Reject or GateCommand.Withdraw => [AwaitingApproval],
        GateCommand.Reopen => [Declined, Rejected],
        GateCommand.Revise => [Declined],
        GateCommand.RetryEffect => [EffectFailed],
        _ => [],
    };

    /// <summary>The state a command moves an item to. Approve and retry move to <c>applying</c>, where the effect runs.</summary>
    public static string Target(GateCommand command) => command switch
    {
        GateCommand.Approve or GateCommand.RetryEffect => Applying,
        GateCommand.Decline => Declined,
        GateCommand.Reject => Rejected,
        GateCommand.Reopen or GateCommand.Revise => AwaitingApproval,
        GateCommand.Withdraw => Withdrawn,
        _ => throw new ArgumentOutOfRangeException(nameof(command)),
    };

    /// <summary>Whether the command records a decision (approve, decline or reject) on the item.</summary>
    public static bool IsDecision(GateCommand command) =>
        command is GateCommand.Approve or GateCommand.Decline or GateCommand.Reject;

    /// <summary>Whether a reason is required: anything that sends an item back or stops it has to say why.</summary>
    public static bool RequiresReason(GateCommand command) =>
        command is GateCommand.Decline or GateCommand.Reject or GateCommand.Reopen;

    /// <summary>Whether only the person may send the command; withdraw and revise are also open to whoever submitted the item.</summary>
    public static bool PersonOnly(GateCommand command) => command is not (GateCommand.Withdraw or GateCommand.Revise);

    /// <summary>The audit word for a statechart event, as the inbox shows it.</summary>
    public static string AuditEvent(string statechartEvent) => statechartEvent switch
    {
        "gate.approve" => "approved",
        "gate.decline" => "declined",
        "gate.reject" => "rejected",
        "gate.reopen" => "reopened",
        "gate.withdraw" => "withdrawn",
        "gate.retry_effect" => "effect_retry",
        "gate.revise" => "revised",
        EffectAppliedEvent => "effect_executed",
        "activity.failed" => "effect_failed",
        _ => statechartEvent,
    };

    public static bool TryParseDecision(string? decision, out GateCommand command)
    {
        switch (decision)
        {
            case "approve":
                command = GateCommand.Approve;
                return true;
            case "decline":
                command = GateCommand.Decline;
                return true;
            case "reject":
                command = GateCommand.Reject;
                return true;
            case "reopen":
                command = GateCommand.Reopen;
                return true;
            default:
                command = default;
                return false;
        }
    }
}
