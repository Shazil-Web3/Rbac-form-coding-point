// Copies the backend's type files into src/types/backend/ so the frontend never has to import
// from ../backend (a separately deployed frontend would not have that folder).
// Run `npm run sync:backend-types` after backend/types changes (e.g. after generate:row-types).
const fs = require('fs');
const path = require('path');

const backendTypesDir = path.join(__dirname, '..', '..', 'backend', 'types');
const outputDir = path.join(__dirname, '..', 'src', 'types', 'backend');
const header = (source) =>
  `// COPIED from backend/types/${source} by scripts/syncBackendTypes.js. Do not hand-edit; re-run \`npm run sync:backend-types\`.\n`;

fs.mkdirSync(outputDir, { recursive: true });

// These two files have no imports, so they are copied as they are.
for (const fileName of ['databaseRows.ts', 'approvalWorkflow.ts']) {
  const source = fs.readFileSync(path.join(backendTypesDir, fileName), 'utf8');
  fs.writeFileSync(path.join(outputDir, fileName), header(fileName) + source);
}

// socketEvents.ts imports socket.io and the express request types and has runtime helpers.
// The browser only needs the event names and payload interfaces, so cut those two parts out.
const socketSource = fs.readFileSync(path.join(backendTypesDir, 'socketEvents.ts'), 'utf8');
const eventNamesStart = socketSource.indexOf('/** Events the browser sends to the server: documents');
const eventNamesEnd = socketSource.indexOf('// Room names used with socket.join()');
const payloadsStart = socketSource.indexOf('// ----------------');
if (eventNamesStart < 0 || eventNamesEnd < 0 || payloadsStart < 0) {
  throw new Error('socketEvents.ts layout changed; update scripts/syncBackendTypes.js');
}
fs.writeFileSync(
  path.join(outputDir, 'socketEvents.ts'),
  header('socketEvents.ts') +
    '// Only the event names and payload interfaces (server-only imports and room helpers left out).\n\n' +
    socketSource.slice(eventNamesStart, eventNamesEnd) +
    socketSource.slice(payloadsStart)
);

console.log('Backend types copied to src/types/backend/');
