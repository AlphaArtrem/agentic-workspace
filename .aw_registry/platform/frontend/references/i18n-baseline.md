# Frontend I18n Baseline

Localization-ready frontend code should treat all user-facing copy and formatting as locale-dependent.

## Baseline

- no hardcoded user-facing strings in core UI flows
- locale-aware date and number formatting
- pluralization and interpolation support
- translated accessibility text where exposed to assistive tech
- layout tolerance for longer translations

## Review Question

- Would this UI still work and read correctly in a longer or differently formatted locale?
