## What and why

<!-- What changes for an agent using the server, and why. Link the issue if there is one. -->

## Output changes

<!-- Will an existing caller see different output for the same call? If yes, say exactly what,
     and give the pull request a `feat!:` or `fix!:` title. Otherwise write "None". -->

## Checklist

- [ ] `npm test` passes, and new behaviour has a test (in `test/real-client.test.js` if it depends on how yahoo-finance2 behaves)
- [ ] Missing or cut data is announced with a `note` or an `{symbol, error}` row, and errors say what to do next
- [ ] `README.md` is updated if behaviour changed (release-please writes `CHANGELOG.md`)
- [ ] No new dependency, or it is pinned exactly and justified above
- [ ] The title follows Conventional Commits; it becomes the changelog line

<!-- If you tried the change against live Yahoo, say which calls and what came back. -->
