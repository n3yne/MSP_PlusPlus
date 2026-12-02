# When to Mock

Mock at **system boundaries** only. In MSP++ those are:

- Ticketing and Microsoft services: the Freshservice and ConnectWise APIs, Microsoft Graph, Copilot (stub `fetch` or the API module)
- Electron itself (already done by `test/electron-stub.js`; extend the stub rather than mocking per test)
- The live web page a site plugin scripts (use `test/page-dom.js`)
- Native Windows addons (`native/windows-*`), which don't load on Linux
- Time and randomness (`jest.useFakeTimers()`, a fixed `Date`)
- File system (sometimes: prefer a real temp folder from `fs.mkdtempSync`)

Don't mock:

- Your own modules
- Internal collaborators
- Anything you control

## Designing for Mockability

At system boundaries, design interfaces that are easy to mock:

**1. Use dependency injection**

Pass external dependencies in rather than creating them internally:

```javascript
// Easy to mock
function fetchTicket(id, { fetch, domain, apiKey }) {
  return fetch(`https://${domain}/api/v2/tickets/${id}`, { headers: authHeader(apiKey) });
}

// Hard to mock
function fetchTicket(id) {
  const settings = loadSettings();
  return require("../net-fetch").fetch(`https://${settings.domain}/api/v2/tickets/${id}`);
}
```

**2. Prefer SDK-style interfaces over generic fetchers**

Create specific functions for each external operation instead of one generic function with conditional logic:

```javascript
// GOOD: Each function is independently mockable
const api = {
  getTicket: (id) => request(`/tickets/${id}`),
  getConversations: (id) => request(`/tickets/${id}/conversations`),
  addNote: (id, body) => request(`/tickets/${id}/notes`, { method: "POST", body }),
};

// BAD: Mocking requires conditional logic inside the mock
const api = {
  request: (endpoint, options) => request(endpoint, options),
};
```

The SDK approach means:
- Each mock returns one specific shape
- No conditional logic in test setup
- Easier to see which endpoints a test exercises
- One place to keep API calls on-demand and light (MSP++ avoids polling ticketing APIs because of rate limits)
