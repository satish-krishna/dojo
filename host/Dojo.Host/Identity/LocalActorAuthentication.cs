using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using Dojo.Host.Options;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Identity;

/// <summary>
/// Who is calling, when the host runs without an identity provider (the single-user desktop and local development).
/// The person at the desktop is whoever presents the desktop window's per-launch secret; every other local caller is an
/// agent. Agents may read and submit proposals; only the person may decide or change what the Gate guards.
/// This is a guardrail between the person's window and agents on the same machine, not a sandbox: an agent running as
/// the same operating-system user with intent to defeat it needs operating-system isolation to stop it.
/// </summary>
public static class DojoActor
{
    public const string ActorTypeClaim = "actor_type";
    public const string Person = "person";
    public const string Agent = "agent";
    public const string LocalPersonSubject = "user:local";
    public const string LocalAgentSubject = "agent:local";
    public const string DesktopSecretHeader = "X-Dojo-Desktop-Secret";

    /// <summary>
    /// True when the caller may decide in the Gate: signed in, and not an agent. Callers authenticated by the local
    /// scheme always carry an explicit actor type, so an unknown local caller is an agent, never a person.
    /// </summary>
    public static bool IsPerson(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true &&
        !string.Equals(user.FindFirstValue(ActorTypeClaim), Agent, StringComparison.OrdinalIgnoreCase);

    public static ClaimsPrincipal LocalPerson(string subject, string name, string authenticationType) =>
        new(new ClaimsIdentity(
            [new Claim("sub", subject), new Claim("name", name), new Claim(ActorTypeClaim, Person)],
            authenticationType));

    public static ClaimsPrincipal LocalAgent(string authenticationType) =>
        new(new ClaimsIdentity(
            [new Claim("sub", LocalAgentSubject), new Claim("name", "Local agent"), new Claim(ActorTypeClaim, Agent)],
            authenticationType));
}

/// <summary>
/// Holds the desktop window's per-launch secret as a SHA-256 hash and compares presented values in constant time.
/// Read once at start-up from <c>Host:Auth:DesktopSecret</c> or, preferably, the first line of standard input.
/// </summary>
public sealed class DesktopSecret
{
    private readonly byte[]? _hash;

    public DesktopSecret(string? secret)
    {
        _hash = string.IsNullOrWhiteSpace(secret) ? null : SHA256.HashData(Encoding.UTF8.GetBytes(secret.Trim()));
    }

    public bool IsConfigured => _hash is not null;

    public bool Matches(string? presented)
    {
        if (_hash is null || string.IsNullOrEmpty(presented))
        {
            return false;
        }

        var candidate = SHA256.HashData(Encoding.UTF8.GetBytes(presented.Trim()));
        return CryptographicOperations.FixedTimeEquals(_hash, candidate);
    }

    /// <summary>Resolves the secret from configuration or standard input; refuses a dev identity outside Development.</summary>
    public static DesktopSecret Load(AuthOptions auth, IHostEnvironment environment, TextReader stdin)
    {
        if (auth.DevIdentity is { } dev && !string.IsNullOrWhiteSpace(dev.Subject) && !environment.IsDevelopment())
        {
            throw new InvalidOperationException(
                "Host:Auth:DevIdentity is allowed only in the Development environment.");
        }

        if (!auth.ReadDesktopSecretFromStdin)
        {
            return new DesktopSecret(auth.DesktopSecret);
        }

        var read = Task.Run(stdin.ReadLine);
        if (!read.Wait(TimeSpan.FromSeconds(15)) || string.IsNullOrWhiteSpace(read.Result))
        {
            throw new InvalidOperationException(
                "Host:Auth:ReadDesktopSecretFromStdin is set, but no secret arrived on standard input.");
        }

        return new DesktopSecret(read.Result);
    }
}

/// <summary>
/// The default authentication scheme when no identity provider is configured: the desktop secret makes the caller the
/// person, a Development-only dev identity stands in for the person in browser development, and anyone else is an agent.
/// </summary>
public sealed class LocalActorAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    DesktopSecret desktopSecret,
    IOptions<DojoHostOptions> hostOptions,
    IHostEnvironment environment)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "DojoLocal";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var principal = Resolve();
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, SchemeName)));
    }

    private ClaimsPrincipal Resolve()
    {
        if (Request.Headers.TryGetValue(DojoActor.DesktopSecretHeader, out var presented) &&
            desktopSecret.Matches(presented.ToString()))
        {
            return DojoActor.LocalPerson(DojoActor.LocalPersonSubject, "Local Operator", SchemeName);
        }

        var dev = hostOptions.Value.Auth.DevIdentity;
        if (environment.IsDevelopment() && !desktopSecret.IsConfigured && dev is { } d && !string.IsNullOrWhiteSpace(d.Subject))
        {
            return DojoActor.LocalPerson(d.Subject!, string.IsNullOrWhiteSpace(d.Name) ? d.Subject! : d.Name!, SchemeName);
        }

        return DojoActor.LocalAgent(SchemeName);
    }
}
