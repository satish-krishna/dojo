using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Shokunin.Statecharts.Durable;
using Shokunin.Statecharts.Runtime;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Keeps the engine's own HTTP API from touching the platform's entity types and definitions, so the Gate's records can
/// change only through <c>GateService</c>. Whoever calls, the person included, the engine route refuses to create, command,
/// publish or deprecate anything whose definition id or entity type is reserved (<c>dojo-</c>), and refuses a definition
/// whose text declares a reserved entity type under another id. The host itself writes these in process, never over HTTP.
/// </summary>
public static class PlatformEntityGuard
{
    public const string ReservedPrefix = "dojo-";

    public static bool IsReserved(string? id) =>
        !string.IsNullOrWhiteSpace(id) && id.Trim().StartsWith(ReservedPrefix, StringComparison.OrdinalIgnoreCase);

    /// <summary>Returns a refusal message when a definition id or its text claims a reserved name, otherwise null.</summary>
    public static string? CheckDefinition(string? definitionId, string? text)
    {
        if (IsReserved(definitionId))
        {
            return $"Definition ids starting with '{ReservedPrefix}' belong to the platform and cannot be changed here.";
        }

        if (!string.IsNullOrWhiteSpace(text) && IsReserved(ReadString(text, "entityType")))
        {
            return $"Entity types starting with '{ReservedPrefix}' belong to the platform and cannot be declared here.";
        }

        return null;
    }

    /// <summary>
    /// Refuses engine writes on reserved names. <paramref name="enginePath"/> is the request path below the engine's
    /// route prefix, for example <c>/v1/entities/gate-3/commands</c>.
    /// </summary>
    public static async Task<string?> CheckRequestAsync(HttpContext http, string enginePath)
    {
        var method = http.Request.Method;
        var segments = enginePath.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length < 2 || !string.Equals(segments[0], "v1", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var resource = segments[1].ToLowerInvariant();

        // DELETE /v1/definitions/{id}/versions/{version}
        if (resource == "definitions" && HttpMethods.IsDelete(method) && segments.Length >= 3)
        {
            return CheckDefinition(Uri.UnescapeDataString(segments[2]), null);
        }

        // POST /v1/definitions { id, kind, text }
        if (resource == "definitions" && HttpMethods.IsPost(method) && segments.Length == 2)
        {
            var body = await ReadBodyAsync(http);
            return CheckDefinition(ReadString(body, "id"), ReadString(body, "text"));
        }

        // POST /v1/entities { id, definitionId, ... }
        if (resource == "entities" && HttpMethods.IsPost(method) && segments.Length == 2)
        {
            var body = await ReadBodyAsync(http);
            return IsReserved(ReadString(body, "definitionId"))
                ? $"Entities of the platform's own types are created only by the platform."
                : null;
        }

        // POST /v1/entities/{id}/commands
        if (resource == "entities" && HttpMethods.IsPost(method) && segments.Length == 4 &&
            string.Equals(segments[3], "commands", StringComparison.OrdinalIgnoreCase))
        {
            var entityId = Uri.UnescapeDataString(segments[2]);
            var store = http.RequestServices.GetService<IEntityStore>();
            var entity = store?.Load(entityId);
            if (entity is not null && (IsReserved(entity.EntityType) || IsReserved(entity.DefinitionId)))
            {
                return "This item belongs to the platform; decide it in the inbox instead.";
            }
        }

        return null;
    }

    private static async Task<string> ReadBodyAsync(HttpContext http)
    {
        http.Request.EnableBuffering();
        using var reader = new StreamReader(http.Request.Body, leaveOpen: true);
        var body = await reader.ReadToEndAsync(http.RequestAborted);
        http.Request.Body.Position = 0;
        return body;
    }

    private static string? ReadString(string json, string property)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                if (string.Equals(prop.Name, property, StringComparison.OrdinalIgnoreCase) &&
                    prop.Value.ValueKind == JsonValueKind.String)
                {
                    return prop.Value.GetString();
                }
            }
        }
        catch (JsonException)
        {
            // Not JSON: the engine rejects it on its own.
        }

        return null;
    }
}
