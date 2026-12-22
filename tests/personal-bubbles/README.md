# PersonalBubbles browser acceptance

These are independent integration scripts and deterministic sample data. They
do not import or modify the application implementation or shared course
fixtures. `browser-acceptance.mjs` is intended to be loaded by a browser page
served from the application origin once a `window.PersonalBubblesAcceptanceAdapter`
is supplied. The adapter exposes the browser actions and observations named in
each case; missing integration methods leave that case `PENDING_INTEGRATION`,
not passing.

Run the dependency-free baseline and write its reproducible evidence report:

```sh
node tests/personal-bubbles/run-baseline.mjs tests/personal-bubbles/evidence-report.json
```

The baseline validates the fixed text, emoji, palette, and deterministic 100/500
sample data. Since this repository does not include PersonalBubbles, the report
intentionally marks every behavior case pending; it does not simulate the
component or claim browser results. Browser cases record frame, scroll, and
drag timings as raw non-negative millisecond samples; no performance threshold
has been specified, so the script does not invent one.

The adapter contract is the method list in each case's `requires` field:
mount/reset, bubble and anchor inspection, pointer hover/drag, reload, global
visibility, edit/delete/undo, tutor composer/context inspection, viewport and
cluster inspection, theme inspection, and performance measurement.
