
using System.Diagnostics;
using QuotesApi.Models;
using QuotesApi.Repositories;

namespace QuotesApi.Performance;

public sealed class QuoteReadBenchmark(
    IQuoteRepository efRepository,
    IDapperQuoteRepository dapperRepository)
{
    public async Task<QuoteReadBenchmarkResult> RunAsync(
        int page,
        int size,
        int? currentUserId,
        int iterations,
        CancellationToken cancellationToken)
    {
        if (iterations < 1)
            throw new ArgumentOutOfRangeException(nameof(iterations));

        // Warm up both repositories.
        for (var i = 0; i < 3; i++)
        {
            await efRepository.GetPageAsync(
                page, size, currentUserId, cancellationToken);

            await dapperRepository.GetPageAsync(
                page, size, currentUserId, cancellationToken);
        }

        var efTimes = new List<double>();
        var dapperTimes = new List<double>();

        var itemsMatch = true;
        var totalCountMatch = true;

        var totalCount = 0;
        var returnedCount = 0;

        for (var i = 0; i < iterations; i++)
        {
            (IReadOnlyList<QuoteReadModel> Items, int TotalCount) efResult;
            (IReadOnlyList<QuoteReadModel> Items, int TotalCount) dapperResult;

            if (i % 2 == 0)
            {
                var efMeasurement = await MeasureAsync(() =>
                    efRepository.GetPageAsync(
                        page, size, currentUserId, cancellationToken));

                var dapperMeasurement = await MeasureAsync(() =>
                    dapperRepository.GetPageAsync(
                        page, size, currentUserId, cancellationToken));

                efResult = efMeasurement.Result;
                dapperResult = dapperMeasurement.Result;

                efTimes.Add(efMeasurement.ElapsedMilliseconds);
                dapperTimes.Add(dapperMeasurement.ElapsedMilliseconds);
            }
            else
            {
                var dapperMeasurement = await MeasureAsync(() =>
                    dapperRepository.GetPageAsync(
                        page, size, currentUserId, cancellationToken));

                var efMeasurement = await MeasureAsync(() =>
                    efRepository.GetPageAsync(
                        page, size, currentUserId, cancellationToken));

                efResult = efMeasurement.Result;
                dapperResult = dapperMeasurement.Result;

                efTimes.Add(efMeasurement.ElapsedMilliseconds);
                dapperTimes.Add(dapperMeasurement.ElapsedMilliseconds);
            }

            itemsMatch &= efResult.Items.SequenceEqual(dapperResult.Items);
            totalCountMatch &= efResult.TotalCount == dapperResult.TotalCount;

            totalCount = efResult.TotalCount;
            returnedCount = efResult.Items.Count;
        }

        return new QuoteReadBenchmarkResult(
            iterations,
            totalCount,
            returnedCount,
            itemsMatch,
            totalCountMatch,
            efTimes.Average(),
            dapperTimes.Average(),
            Median(efTimes),
            Median(dapperTimes));
    }

    private static async Task<(T Result, double ElapsedMilliseconds)>
        MeasureAsync<T>(Func<Task<T>> operation)
    {
        var stopwatch = Stopwatch.StartNew();

        var result = await operation();

        stopwatch.Stop();

        return (result, stopwatch.Elapsed.TotalMilliseconds);
    }

    private static double Median(List<double> values)
    {
        var sorted = values.OrderBy(value => value).ToArray();
        var middle = sorted.Length / 2;

        return sorted.Length % 2 == 0
            ? (sorted[middle - 1] + sorted[middle]) / 2
            : sorted[middle];
    }
}

public sealed record QuoteReadBenchmarkResult(
    int Iterations,
    int TotalCount,
    int ReturnedCount,
    bool ItemsMatch,
    bool TotalCountMatch,
    double EfCoreAverageMs,
    double DapperAverageMs,
    double EfCoreMedianMs,
    double DapperMedianMs);
