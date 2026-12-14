# Contributions policy

What `@claude policy check` applies to an issue or pull request from outside the project, and the shape of its reply.
The check runs when the owner asks for it; issue triage runs on its own (`.github/workflows/claude-issue-triage.yml`).

## Reply

Brief: the author reads it, and its agent works through every line. First line, one of:

- `ACCEPT` - meets every rule below
- `FIX FIRST` - acceptable once the listed items change
- `DECLINE` - a rule below excludes it
- `CLOSED` - a campaign, closed by the check

Then at most three bullets, one line each: the rule that decided, and each change to make. For `CLOSED`, one line:
the repository count and the policy link, then the campaign's other issues or pull requests, one `owner/repo#N` per
line. Nothing else: no other evidence, no file excerpts, no list of what was not run, no
notes on earlier checks, no defense, no summary of the diff.

## Rules

### Campaigns

The definition and the reply text are in the triage prompt (`claude-issue-triage.yml`, step 0). For a pull request,
count the author's pull requests with `gh search prs --author <login>`. One that adds or promotes a product (a provider,
a preset, a docs mention) counts toward a campaign even when its code is written for this repository: an agent writes
that at no cost. One that only fixes a defect here, adding and promoting nothing, is judged as a fix, under Paid and affiliated work;
a fix that also adds or promotes the product counts toward the campaign. A provider pull request that meets the
first rule under Providers is judged as a provider, not closed.

A campaign is the only case the check closes on its own, and it adds the `campaign` label, which groups campaigns
across issues and pull requests. Every other verdict waits for the owner.

The close lists the campaign's other issues or pull requests. The list is the evidence, and GitHub shows each listed
item a reference back to the close, so the maintainers of those repositories see that it is a campaign.

### Providers

A pull request that adds a provider, as a host preset or a dynamic backend:

- Reviewed once the provider's own website, docs or GitHub present big-AGI as a supported client, with setup steps
  (host, key, a model), and the pull request links that page: it shows the provider uses and maintains the
  integration on its side. Until then, `FIX FIRST`
- `DECLINE` a new registered vendor for an OpenAI-compatible API; rule and reasons in [LLM-vendor-integration.md](../modules/LLM-vendor-integration.md)
- `ACCEPT` needs proof, all of it in the pull request:
  - the dynamic backend path of that guide
  - a description that matches the provider's own pages: no privacy, hosting or performance claim those pages do not make
  - a model list, a chat completion and a streamed reply, run through big-AGI against the provider
- Any OpenAI-compatible host already works without a preset (Models > OpenAI, custom host): a preset adds discovery only

### Paid and affiliated work

- `DECLINE` a pull request the author is paid for on merge (bounties, pay-per-merge programs)
- An author who works for, or is paid by, the product a change touches says so in the pull request; when it is missing, the check asks for it (`FIX FIRST`)
- Disclosed and a real fix: judged as any fix. Promotional text for the product comes out first (`FIX FIRST`); naming it as one option among alternatives is fine

### Security reports

Rules and scope are in [SECURITY.md](../../SECURITY.md). Triage answers a vulnerability filed as a public issue with the
`security` label and a short reply, never an analysis (`claude-issue-triage.yml`, SECURITY REPLY). A check on one:

- `DECLINE` when a release already fixes it (link the fix commit and the release), when it is documented behavior, or
  when it repeats an earlier report. No advisory and no credit follow
- `FIX FIRST` for anything else: the report moves to the private channel, and the check says nothing on whether it holds

### Code

- The rules of `CLAUDE.md`, and the KB document of the area touched
- `main` takes the open-source app; hosted features are out of scope
- The check cannot run code from an outside pull request, and never repeats the author's test results as verified

## Limits

The check never merges and never approves.
