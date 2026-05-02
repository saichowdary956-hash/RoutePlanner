const fs = require('fs');
const path = require('path');

const fp = path.join(__dirname, 'usStatesCities.json');
if (!fs.existsSync(fp)) {
  console.error('File not found:', fp);
  process.exit(1);
}

// Backup original
fs.copyFileSync(fp, fp + '.bak');

let s = fs.readFileSync(fp, 'utf8');

// Repair common truncation: replace a broken token like `"incorporate` and its partial line
// with a valid `"incorporated": true,` keeping surrounding indentation.
const fixed = s.replace(/"incorporate[^\n]*\n\s*"/, '"incorporated": true,\n    "');

if (fixed === s) {
  console.log('No broken token found — file appears OK. Backup created at usStatesCities.json.bak');
} else {
  fs.writeFileSync(fp, fixed, 'utf8');
  console.log('Fixed usStatesCities.json and created backup usStatesCities.json.bak');
}