using System.Diagnostics;
using System.Security.Claims;
using System.Text.RegularExpressions;

namespace Dojo.Host.Logging;

/// <summary>
/// Structured API request-logging and correlation middleware for all `/api/*` endpoints (built-in Knowledge Base,
/// Gate, Auth, and YARP-proxied external module backends). Propagates a sanitized `X-Correlation-Id` into
/// `HttpContext.TraceIdentifier` (which YARP forwards as `X-Dojo-Correlation-Id`) and echoes it on responses.
/// </summary>
public sealed partial class ApiActivityLoggingMiddleware(
    RequestDelegate next,
    ILogger<ApiActivityLoggingMiddleware> logger)
{
    public const string CorrelationHeader = "X-Correlation-Id";

    public async Task InvokeAsync(HttpContext context)
    {
        var path = context.Request.Path.Value ?? string.Empty;
        if (!path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase) ||
            path.Equals("/api/events", StringComparison.OrdinalIgnoreCase))
        {
            await next(context);
            return;
        }

        var correlationId = ResolveCorrelationId(context);
        context.TraceIdentifier = correlationId;
        context.Response.OnStarting(() =>
        {
            context.Response.Headers[CorrelationHeader] = correlationId;
            return Task.CompletedTask;
        });

        var moduleId = ExtractModuleId(path);
        var method = context.Request.Method;
        var subject = ResolveSubject(context);
        var started = Stopwatch.GetTimestamp();

        try
        {
            await next(context);
            var elapsedMs = Math.Round(Stopwatch.GetElapsedTime(started).TotalMilliseconds, 1);
            var statusCode = context.Response.StatusCode;
            var level = statusCode >= 500
                ? LogLevel.Error
                : statusCode >= 400
                    ? LogLevel.Warning
                    : LogLevel.Information;

            logger.Log(
                level,
                "Module API {Method} {Path} [{ModuleId}] -> {StatusCode} in {ElapsedMs}ms (subject={Subject}, correlationId={CorrelationId})",
                method,
                path,
                moduleId,
                statusCode,
                elapsedMs,
                subject,
                correlationId);
        }
        catch (Exception ex)
        {
            var elapsedMs = Math.Round(Stopwatch.GetElapsedTime(started).TotalMilliseconds, 1);
            logger.LogError(
                ex,
                "Module API {Method} {Path} [{ModuleId}] failed after {ElapsedMs}ms (subject={Subject}, correlationId={CorrelationId})",
                method,
                path,
                moduleId,
                elapsedMs,
                subject,
                correlationId);
            throw;
        }
    }

    public static string ExtractModuleId(string path)
    {
        if (path.StartsWith("/api/modules/", StringComparison.OrdinalIgnoreCase))
        {
            var rest = path["/api/modules/".Length..];
            var slash = rest.IndexOf('/');
            var segment = slash >= 0 ? rest[..slash] : rest;
            if (!string.IsNullOrWhiteSpace(segment))
                return segment.ToLowerInvariant();
        }

        if (path.StartsWith("/api/gate", StringComparison.OrdinalIgnoreCase))
            return "gate";

        return "shell";
    }

    private static string ResolveCorrelationId(HttpContext context)
    {
        var incoming = context.Request.Headers[CorrelationHeader].FirstOrDefault()?.Trim();
        if (!string.IsNullOrEmpty(incoming) && SafeCorrelationPattern().IsMatch(incoming))
            return incoming;

        return context.TraceIdentifier;
    }

    private static string ResolveSubject(HttpContext context) =>
        context.User.FindFirstValue("sub")
        ?? context.User.FindFirstValue(ClaimTypes.NameIdentifier)
        ?? context.User.Identity?.Name
        ?? "anonymous";

    [GeneratedRegex("^[a-zA-Z0-9._-]{1,64}$", RegexOptions.CultureInvariant)]
    private static partial Regex SafeCorrelationPattern();
}
