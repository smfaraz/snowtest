# Security Specification - ServiceNow Sentinel

## Data Invariants
- A `UserConfig` must belong to a valid authenticated user.
- The `userId` field in `UserConfig` must strictly match the UID of the requester.
- Only the owner of a `UserConfig` can read or write it.

## The "Dirty Dozen" Payloads

1. **Identity Spoofing**: Attempt to create a config for another user's UID.
2. **Shadow Field Injection**: Attempt to add `isAdmin: true` to a config.
3. **Ghost Update**: Attempt to update another user's config.
4. **Invalid URL**: Attempt to save a non-URL string as `instance`.
5. **Unauthorized Read**: Attempt to get another user's credentials.
6. **Malicious ID**: Attempt to use a 1MB string as a document ID.
7. **Type Mismatch**: Attempt to send a boolean for the `instance` field.
8. **Missing Required**: Attempt to create a config without a `password`.
9. **Email Spoof**: Attempt to gain access using an unverified email (if restricted).
10. **Query Scrape**: Attempt to list all user configs.
11. **Resource Exhaustion**: Attempt to write a 1MB password.
12. **Race Condition**: Attempt to update `updatedAt` with a client-side past timestamp.

## The Test Runner (firestore.rules.test.ts)
```typescript
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
// ... test logic ...
```
