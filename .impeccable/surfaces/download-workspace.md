# Snagly download workspace
Mode: Operate. Artifact: entrypoints/popup/index.html and app.css.
Direction: media library in deep green, neutral green-tinted surfaces, thumbnail-led split view, compact controls, readable numeric download metrics.
Decision: implementation-led correction. User asked to stop delivering previews and actually remodel UI; no additional design-choice gate. Automatic download on quality selection is explicitly confirmed.
Seed reference: seed:0b07249e54817ebc. Library direction chosen by implementer, not represented as user approval.
Required: light/dark/system, reduced motion, responsive 320/600/960, keyboard preferences, errors with recovery, honest source estimates vs confirmed final file size.
Preserve: supported sites, download engine, security boundaries, close only after browser accepts media bytes.
Evidence: .output/ui-ready-{320,600,960}.png, ui-dark-*.png, ui-error-*.png, ui-real-download.png; live-ui-download.log.
