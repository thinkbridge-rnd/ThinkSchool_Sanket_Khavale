import http from 'k6/http';
import { check } from 'k6';

export const options = {
    scenarios: {
        stampede: {
            executor: 'per-vu-iterations',
            vus: 5,
            iterations: 1,
            maxDuration: '15s',
        },
    },
};

export default function () {
    const response = http.get(
        'http://localhost:5029/api/quotes?page=2&size=20'
    );

    check(response, {
        'status is 200': (r) => r.status === 200,
    });
}
