# Changelog

All notable changes to Nexus are documented here. Versions follow SemVer.

## [Unreleased]

### Added

- Command palette and global keyboard shortcuts.
- `Ctrl/Cmd+L` toggles the theme.
- Changelog entry and modal.
- Backup import/export in settings.
- Model config page in the left navigation (provider and image generation tabs).
- Memory page in the left navigation.
- Model config, memory, and knowledge entries in the app menu and tray.
- Send mid-run guidance (text, images, file references) from the composer to steer the running agent; the sent guidance shows an inline “Steering” indicator until the agent reads it, then looks like a normal message.

### Changed

- The settings modal now only keeps general, appearance, terminal, shortcuts, cache, and migration; providers, image generation, and memory moved to the left navigation.
- Adding or editing a provider or image model now uses a dialog instead of replacing the list inline.
- Left navigation order is now Sessions, Model config, Extensions, Memory, Knowledge.
- The status-bar terminal entry (and `Cmd/Ctrl+J`) is now only available on the Sessions page.
- The approval policy can be changed while a run is in progress; switching to always or workspace also approves the pending approval.
- Model stream drops and timeouts are now resumable: the run ends as interrupted and the input offers a "Continue" entry instead of a hard failure.

### Fixed

- The skin selector stayed on its previous value on the first selection.
- Sessions could open without the message list pinned to the bottom.
- System prompts and test coverage for small context windows.
- A mid-run steer message is no longer merged into the run's assistant bubble; it sits between, and the reply is a new bubble.
