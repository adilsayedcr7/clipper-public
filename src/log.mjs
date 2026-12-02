// Console output plus a short memory of recent lines for the web screen.
export const lines = [];
export function log(msg) {
  const line = `${new Date().toLocaleTimeString('en-GB')}  ${msg}`;
  console.log(line);
  lines.push(line);
  if (lines.length > 200) lines.shift();
}
