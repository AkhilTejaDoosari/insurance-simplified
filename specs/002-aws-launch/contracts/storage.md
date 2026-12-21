# Contract: every storage adapter

One test suite runs against the local, Supabase and S3 adapters (S3 through a fake server in tests, the real bucket in the
live check).

| Rule | Interface |
|---|---|
| Writing an existing key does not change it | `ObjectStore.put` |
| Reading a missing key gives "nothing", not an error | `ObjectStore.get` |
| Deleting a missing key is fine | `ObjectStore.delete` |
| A bad key is refused before any network call | all |
| Listing a session prefix returns every file under it and none from another session | `PrefixObjects.keys` |
| Removing returns how many were removed | `PrefixObjects.remove` |
| A signed upload works for one key, `application/pdf`, the exact declared size (at most 20 MiB) and 10 minutes | signed upload |
| The sample is copied into a session on the server side | `SampleObjectStore.copyToSession` |
| Errors name the operation and status only: never a key, address or body | all |
