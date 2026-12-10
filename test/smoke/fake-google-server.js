'use strict';

// Runs the stand-in Google (test/fake-google.js) as a program of its own, so
// that it outlives one run of Koode: the account test starts Koode twice, as
// two Macs of the same person. Writes its address to the file given.

const fs = require('node:fs');
const { FakeGoogle } = require('../fake-google');

const google = new FakeGoogle();
google.start().then((url) => {
  fs.writeFileSync(process.argv[2], url);
});
process.on('SIGTERM', () => {
  google.stop();
  process.exit(0);
});
