using System.Text.Json;
using Dojo.Host.Options;
using Kata.Workflows;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Changes;

/// <summary>The person's machine-local Jira settings: whether Jira is switched on, and the Atlassian email for Jira Cloud. Never holds a token.</summary>
public sealed record JiraSettingsDto(bool Enabled, string? Email);

/// <summary>Request to save (or forget, when empty) a Jira API token or PAT for a site via <c>kata changes ticket login</c> stdin.</summary>
public sealed record SaveJiraTokenRequest(string Host, string Token);

/// <summary>Request to set a system's Jira site and optional project key in <c>intent/&lt;system&gt;/jira.json</c>.</summary>
public sealed record SaveJiraSiteRequest(string Host, string? Project = null);

/// <summary>Request to move a Jira ticket along one of the transitions Jira currently offers.</summary>
public sealed record MoveJiraTicketRequest(string Transition);

/// <summary>
/// Persists the machine-local Jira switch and optional Atlassian Cloud email in <c>&lt;dataDir&gt;/repos/jira-settings.json</c>
/// so it stays outside cloned repositories and never stores a Jira token (tokens go directly to the OS credential store
/// through <c>kata changes ticket login</c> standard input).
/// </summary>
public sealed class JiraSettingsService
{
    public const string FileName = "jira-settings.json";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
    };

    private readonly object _gate = new();
    private readonly string _settingsPath;

    public JiraSettingsService(IOptions<DojoHostOptions> hostOptions, IHostEnvironment env)
    {
        var reposRoot = DojoDataPaths.ResolveReposPath(hostOptions.Value, env);
        _settingsPath = Path.Combine(reposRoot, FileName);
    }

    public string SettingsPath => _settingsPath;

    public JiraSettingsDto Get()
    {
        lock (_gate)
        {
            return ReadUnsafe();
        }
    }

    public JiraSettingsDto Save(JiraSettingsDto settings)
    {
        var normalized = Normalize(settings);
        lock (_gate)
        {
            var dir = Path.GetDirectoryName(_settingsPath);
            if (!string.IsNullOrEmpty(dir))
            {
                Directory.CreateDirectory(dir);
            }

            var tmp = $"{_settingsPath}.{Guid.NewGuid():N}.tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(normalized, JsonOptions));
            File.Move(tmp, _settingsPath, overwrite: true);
            return normalized;
        }
    }

    public KataJiraAccess Access()
    {
        var current = Get();
        return new KataJiraAccess(current.Enabled, current.Email);
    }

    private JiraSettingsDto ReadUnsafe()
    {
        if (!File.Exists(_settingsPath))
        {
            return new JiraSettingsDto(false, null);
        }

        try
        {
            var raw = File.ReadAllText(_settingsPath);
            var parsed = JsonSerializer.Deserialize<JiraSettingsDto>(raw, JsonOptions);
            return parsed is null ? new JiraSettingsDto(false, null) : Normalize(parsed);
        }
        catch (Exception ex) when (ex is IOException or JsonException)
        {
            return new JiraSettingsDto(false, null);
        }
    }

    private static JiraSettingsDto Normalize(JiraSettingsDto settings)
    {
        var email = string.IsNullOrWhiteSpace(settings.Email) ? null : settings.Email.Trim();
        return new JiraSettingsDto(settings.Enabled, email);
    }
}
