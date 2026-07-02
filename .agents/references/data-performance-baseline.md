# Data Performance Baseline

Data performance review should stay focused on actual cost drivers rather than datastore brand names.

## Common Cost Drivers

- full or wide scans
- poor index alignment
- oversized pages or batches
- expensive joins or lookups
- large payload return size
- repeated writes caused by denormalization or backfill strategy

## Review Question

- Which part of this change creates the most additional work for the datastore?
