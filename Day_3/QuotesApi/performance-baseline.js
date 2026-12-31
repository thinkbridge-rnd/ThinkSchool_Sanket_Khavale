import http from 'k6/http';
import { check, sleep } from 'k6';

// export const options = {
//     vus: 1,
//     iterations: 10,
// };
// export const options = {
//     vus: 1,
//     iterations: 10,
//     summaryTrendStats: [
//         'avg',
//         'min',
//         'med',
//         'max',
//         'p(90)',
//         'p(95)',
//         'p(99)',
//     ],
// };
// export const options = {
//     vus: 5,
//     duration: '1m',
//     summaryTrendStats: [
//         'avg',
//         'min',
//         'med',
//         'max',
//         'p(90)',
//         'p(95)',
//         'p(99)',
//     ],
// };

// export default function () {
//     const response = http.get(
//         'http://localhost:5029/api/quotes/performance/optimise-authors'
//         // 'http://localhost:5029/api/quotes/performance/slow-authors'
//     );
//     console.log(
//         `Status: ${response.status}, Duration: ${response.timings.duration.toFixed(2)} ms`
//     );
//     check(response, {
//         'HTTP status is 200': (r) => r.status === 200,
//     });
// }

export const options = {
    vus: 5,
    duration: '30s',
    summaryTrendStats: [
        'avg',
        'min',
        'med',
        'max',
        'p(90)',
        'p(95)',
        'p(99)',
    ],
};
export default function () {
    const response = http.get(
        'http://localhost:5029/api/quotes?page=1&size=20'
    );

    check(response, {
        'status is 200': (r) => r.status === 200,
        'response contains items': (r) => {
            const body = r.json();
            return Array.isArray(body.items);
        },
    });

    sleep(1);
}