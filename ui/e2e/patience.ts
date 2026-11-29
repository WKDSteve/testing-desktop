// How long a browser test waits for what the real engine has to answer first.
//
// A wait after a click that asks the engine (the detail of a repository, its findings, its sheets, a run that starts, a
// step, a request built for an AI, a read of the fleet after an event) waits for an answer the hub gives up to 165 s
// for (ENGINE_TIMEOUT and its margin). A call of the engine takes 0.2 s on an idle machine and 3 to 5 s on a loaded one
// (24 busy editors of normal priority on 12 cores, 2026-11-29); there the list of sheets came after 30 s, a run stood
// before its first step after 33 s and the detail of a repository missed 15 s, as in the CI run 46204979957 on the same
// machine. The tests ask whether the state comes, not how fast.

/** The patience of one wait for an answer of the engine. */
export const ENGINE = { timeout: 120_000 };

/** The limit of a test that holds several such waits: on that loaded machine one took 72 s of the 60 s of the config. */
export const ENGINE_TEST_TIMEOUT = 300_000;
