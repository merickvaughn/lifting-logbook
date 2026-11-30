-- Probe for #1540: a no-op migration whose pull_request staging run must not reach the shared
-- staging database. This PR is never merged.
SELECT 1;
