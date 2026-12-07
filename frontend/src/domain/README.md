These five files are verbatim copies of `backend/src/domain/{normalize,duplicates,categories,classify,limits}.ts`.
Railway builds each service from its own folder, so the code cannot be shared directly. The offline client uses
them to give the same duplicate warnings and automatic categories while offline.
`drift.test.ts` fails if a copy differs from the backend original: change the backend file, then re-copy it.
