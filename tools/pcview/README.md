# Claim viewer (the Oxford Progress Claims app, inside each job)

The **Claim viewer** tab on every job runs the Oxford Progress Claims app in a frame. It works on the job's **Progress claim**: the claim
lines, their %, previously approved and the claim history come from it, and a claim % changed in the viewer is written back to that line.
The viewer's own part (site workings, notes, done-on-site % and settings) is saved with the job (`project/pcview`). The buildings and
levels it draws come from the job's claim: Payapps-style section names (`3.07 Level 5 (Building A)`), or the claim's headings (a
heading like `Building E (East Tower)` with level sub-headings, or `Separable Portion 3 - Tower C`).

- `orig.html`, `orig_model.js`: the Progress Claims app as supplied (no project data).
- `chunk_model.js`, `chunk_draw.js`: what's added to it (reading the job's claim, its buildings and levels, the drawing).
- `make_pcview.py`: builds `pcview.html` from `orig.html` and the chunks (each change is an exact replacement, so a newer `orig.html`
  that no longer fits stops with a message).
- `embed.py <src/app.html> <pcview.html>`: puts `pcview.html` into the app as `PCV_HTML` (the frame's page).
- `t_model.js`: checks the model on the four claim layouts the jobs have.

To update the viewer from a newer copy of the app: replace `orig.html`, run `python3 make_pcview.py`, `node t_model.js`, then
`python3 embed.py ../../src/app.html pcview.html` and build as usual.
