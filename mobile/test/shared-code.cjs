// The app shares the site's game code (../app/src). In the real build Metro finds that code's packages in THIS folder
// (metro.config.js). This does the same for `npm test`, so the phone tests run without installing app/ first.
const Module = require('node:module')
const path = require('node:path')

const shared = path.resolve(__dirname, '..', '..', 'app', 'src') + path.sep
const here = module
const original = Module._resolveFilename
Module._resolveFilename = function (name, parent, ...rest) {
  const aPackage = !/^[./]|^[a-z]:|^(node|file):/i.test(name)
  return original.call(this, name, aPackage && parent?.filename?.startsWith(shared) ? here : parent, ...rest)
}
