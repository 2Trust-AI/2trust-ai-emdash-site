// Entry for `node --test test/`: Node 25 resolves a directory argument to test/index.js.
// `node --test` with no argument also finds the *.test.mjs files directly.
import './ids.test.mjs';
import './collect.test.mjs';
import './beacon.test.mjs';
