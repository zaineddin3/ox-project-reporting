# Defects tab
`defects.html` is the page behind the Defects tab. After changing it, run:
`python3 tools/defects/embed.py src/app.html && python3 build.py`
It runs in a frame and reaches the job only through `OXDEF` in `src/app.html`. Records are kept in the job's `defects` list.
