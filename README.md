<p align="center">
  <img src="./assets/passtoken/icon-192x192.png" width="80" height="80" alt="PassToken logo" />
</p>

# PassToken

PassToken is an **unofficial fork of T3 Code**. It is independently maintained and is not affiliated with or endorsed by T3 Tools, Inc. The upstream source is used under the [MIT License](./LICENSE).

Use your existing coding-agent accounts in one app. PassToken can hand a thread to a different account and model when the provider reports that its remaining usage is low.

## Install on Windows

1. Download **PassToken for Windows x64** from the [PassToken GitHub releases](https://github.com/JungyuOO/t3code-passtoken/releases).
2. Run the installer and open PassToken. If you use WSL, choose the distribution where your coding agents are installed.
3. Connect your accounts under **Settings → Providers**.

PassToken uses its own desktop profile and stores server data in `~/.passtoken` by default, including inside its WSL distribution. It honors an explicit `T3CODE_HOME`. Its Windows CLI launcher is `passtoken.cmd` in the app's `bin` directory under that home, leaving your existing `t3` command in place.

## Set up automatic switching

Under **Settings → Threads → PassToken**, enable automatic switching and add at least two account and model pairs. Drag them into your preferred order. By default, PassToken switches when the reported remaining usage reaches 5%. It keeps the same thread and sends selected context to the next account. Automatic switching is off until you enable it.

See [usage and limits](./docs/user/usage.md#continue-a-thread-with-passtoken) for the optional source-model summary, usage reporting, and provider terms.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
