# Provider adapters

The public package API and the optional HTTP and stdio gateways call the same
registry in `tools.mjs`. Provider clients make no external calls on import.
Each request has its own cancellation signal and credentials. Native adapters
launch allowlisted CLI queries only, with no Agent keys in the child environment.
Use `node --test test/*.test.mjs` in the package directory for offline tests.
