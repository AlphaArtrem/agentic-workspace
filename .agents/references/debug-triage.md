# Debug Triage

Use this sequence when investigating unexpected behavior:

1. Reproduce the symptom with the smallest reliable command or workflow.
2. Capture the exact failure, inputs, environment, and expected behavior.
3. Identify the boundary where expected behavior first diverges.
4. Add or update a regression test when practical.
5. Implement the smallest fix.
6. Re-run the reproduction and the relevant test suite.

Do not patch symptoms before identifying the failing boundary.
