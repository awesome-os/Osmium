# Osmium
Osmium (symbol Os, atomic number 76) is a hard, brittle, bluish-white transition metal in the platinum group the densest naturally occurring element on Earth, with a density of about 22.59 g/cm³

## What does it Solve?
It offers you a Complet Desktop Shell Expirence while it can be used also embedded.

## How to run it?

Execution methods:
- boot
  - Legacy BIOS+MBR + UGDF 1.0
  - UEFI + UGDF 1.0 (transitions between vt100 up to GOP)
- shell-b8g => b8g.loadModule("ugdf-b8g").call(b8g.loadModule("osmium"))
- shell-v8-b8g => b8g.loadModule("ugdf-b8g").call(b8g.loadModule("osmium"))
- node-b8g => import("b8g-node").then(({ loadModule })=> loadModule("ugdf-b8g", { run: [loadModule("osmium")] }))
- nodejs => import("awesome-os/osmium").then( osmium => osmium.run({}) )


shell-b8g => a Shell implementation based on libb8g and b8g_abi allows you to create interactive and none interactive sessions
implements oci container management
shell-b8g-v8 => a Successor to just-js/{just-js,smol,lo} implements a v8 based repl that is cross platform arch posix compatible.
node-b8g => is 1:1 node but build for the b8g architecture and with code reuse in mind.
b8g-node => the b8g.node module it allows to execute libb8g_loadmodule(specifier,cpabilityToken)
b8g.wasm => 


```
WebAssembly.instantiateStreaming(fetch("simple.wasm"), importObject).then(
  ({ instance, module }) => {
    // Do something with the results!
    // Call an exported function:
    instance.exports.exported_func();

    // or access the buffer contents of an exported memory:
    const dv = new DataView(instance.exports.memory.buffer);

    // or access the elements of an exported table:
    const table = instance.exports.table;
    console.log(table.get(0)());
  },
);

fetch("module.wasm")
  .then((response) => response.arrayBuffer())
  .then((bytes) => WebAssembly.instantiate(bytes, importObject))
  .then(({ instance, module }) => {
    // Call an exported function:
    instance.exports.exported_func();

    // or access the buffer contents of an exported memory:
    const dv = new DataView(instance.exports.memory.buffer);

    // or access the elements of an exported table:
    const table = instance.exports.table;
    console.log(table.get(0)());
  });

  
