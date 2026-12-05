using System.Net.Http.Json;
using Dojo.Host.Gate;

namespace Dojo.Host.Tests;

/// <summary>
/// The durable Gate applies an approved change in the background (the <c>applying</c> state's activity), so a test that
/// checks the change waits for the item to settle rather than reading the decision's response.
/// </summary>
internal static class GateTestSupport
{
    public static async Task<GateSubmissionRecord> WaitForStatusAsync(
        HttpClient client,
        string gateItemId,
        params string[] statuses)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        GateSubmissionRecord? last = null;
        while (DateTime.UtcNow < deadline)
        {
            last = await client.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{gateItemId}");
            if (last is not null && statuses.Contains(last.Status))
            {
                return last;
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"Gate item {gateItemId} stayed '{last?.Status}', expected one of: {string.Join(", ", statuses)}.");
    }
}
