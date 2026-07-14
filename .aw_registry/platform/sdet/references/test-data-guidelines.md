# Test Data Guidelines

Test data should make execution reproducible without hiding dependencies or leaking unsafe values.

## Guidelines

- use deterministic or clearly generated values
- isolate mutable shared data where possible
- label created resources so cleanup is straightforward
- avoid production secrets, real user data, and ambiguous fixture names
- capture key identifiers in safe annotations or logs when they help debugging
- include enough variation for filtering, search, empty states, and long text
- give records platform-meaningful statuses and relationships so flows behave realistically

## Review Questions

- Could another engineer reproduce this failure from the recorded data?
- Does the test data reveal what the scenario actually depends on?
- Is any sensitive value being exposed unnecessarily?
