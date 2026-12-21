# Security

The latest release is the supported version. Fixes go into the next release.

## Report a vulnerability

Use GitHub's
[private vulnerability form](https://github.com/mislam09/unt-registration-plus/security/advisories/new)
instead of a public issue. If you cannot use the form, write to
[mohammadislam5@my.unt.edu](mailto:mohammadislam5@my.unt.edu). Include:

- the extension's version from `chrome://extensions`, or the commit you tested
- the steps that show the problem
- what someone could do with it

Leave out passwords, student records and screenshots of signed-in myUNT pages. Please keep the
problem private until a release fixes it.

## Test safely

Test against your own copy, which [docs/development.md](docs/development.md) explains how to run.
Do not load-test the public server or test against UNT's systems. Report a problem in myUNT to
UNT.

[Privacy](docs/privacy.md) lists what the extension and the server read, store and send.
[Extension](docs/extension.md#isolation-from-the-page) describes how the panel is separated from
the page it runs on.
