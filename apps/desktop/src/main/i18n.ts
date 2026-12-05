/**
 * 主进程文案：仅用于**面向用户**的字符串（原生对话框标题、安装确认、ask_user 选项、
 * 系统通知、会话导出标签）。语言取自持久化的界面语言设置。
 *
 * 注意：给模型的文本一律英文，不走这里；渲染层文案走渲染进程 i18n。
 */
import type { AppLanguage } from '@shared/ipc/contracts';

type Entry = { zh: string; en: string };

/** 主进程用户可见文案字典；新增 key 时同时补 zh/en */
const dict: Record<string, Entry> = {
  'dialog.importKnowledgeFile': { zh: '导入知识库文件', en: 'Import knowledge file' },
  'dialog.selectKnowledgeDir': { zh: '选择知识库目录', en: 'Choose knowledge directory' },
  'dialog.selectWorkspace': { zh: '选择工作区', en: 'Choose workspace' },
  'dialog.importPluginFolder': { zh: '导入插件文件夹', en: 'Import plugin folder' },
  'dialog.exportBackup': { zh: '导出 Nexus 数据备份', en: 'Export Nexus data backup' },
  'dialog.selectBackup': { zh: '选择 Nexus 数据备份', en: 'Choose Nexus data backup' },
  'dialog.exportSession': { zh: '导出会话', en: 'Export session' },
  'dialog.selectTerminalCwd': { zh: '选择终端工作目录', en: 'Choose terminal working directory' },
  'dialog.selectShell': { zh: '选择 Shell', en: 'Choose shell' },
  'dialog.importSkillFolder': { zh: '导入 Skill 文件夹', en: 'Import skill folder' },
  'dialog.saveAs': { zh: '另存为', en: 'Save as' },
  'python.installRuntimeTitle': { zh: '安装 Python 运行时', en: 'Install Python runtime' },
  'python.installRuntimeDesc': {
    zh: '本机未检测到可用 Python。将下载并安装独立运行时到应用数据目录（python-build-standalone，约 40–70MB）。',
    en: 'No usable Python was detected. An isolated runtime will be downloaded into the app data directory (python-build-standalone, about 40–70MB).'
  },
  'python.installDepsTitle': { zh: '安装 Python 依赖', en: 'Install Python dependencies' },
  'python.installDepsDesc': {
    zh: '将通过 pip 联网安装：{packages}',
    en: 'Will install over the network via pip: {packages}'
  },
  'agent.imageModelQuestion': { zh: '使用哪个生图模型？', en: 'Which image model should be used?' },
  'agent.allow': { zh: '允许', en: 'Allow' },
  'agent.deny': { zh: '拒绝', en: 'Deny' },
  'notify.completed': { zh: '任务完成', en: 'Task completed' },
  'notify.completedBody': { zh: 'Run 已完成', en: 'Run completed' },
  'notify.failed': { zh: '任务失败', en: 'Task failed' },
  'notify.failedBody': { zh: 'Run 执行失败', en: 'Run failed' },
  'notify.paused': { zh: '等待继续', en: 'Waiting to continue' },
  'notify.pausedBody': { zh: 'Run 已暂停，可继续执行', en: 'Run paused; you can continue' },
  'notify.approval': { zh: '等待审批', en: 'Approval required' },
  'notify.approvalBody': { zh: '有操作需要你确认', en: 'An action needs your confirmation' },
  'notify.question': { zh: '等待回答', en: 'Answer required' },
  'notify.questionBody': {
    zh: 'Agent 正在等待你的回答',
    en: 'The agent is waiting for your answer'
  },
  'export.reasoning': { zh: '思考过程', en: 'Reasoning' },
  'export.tool': { zh: '工具：{name}', en: 'Tool: {name}' },
  'export.toolResult': { zh: '工具结果', en: 'Tool result' },
  'export.toolFailed': { zh: '工具失败', en: 'Tool failed' },
  'export.checkpoint': { zh: '检查点', en: 'Checkpoint' },
  'export.checkpointRestored': { zh: '检查点恢复', en: 'Checkpoint restored' },
  'export.approvalRequest': { zh: '审批请求', en: 'Approval request' },
  'export.approvalResolved': { zh: '审批结果', en: 'Approval resolved' },
  'export.file': { zh: '文件', en: 'File' },
  'export.truncated': { zh: '…[已截断]', en: '…[truncated]' },
  'export.usage': {
    zh: '输入 token：{input}\\n输出 token：{output}\\n费用：${cost}',
    en: 'Input tokens: {input}\\nOutput tokens: {output}\\nCost: ${cost}'
  },
  'export.roleUser': { zh: '用户', en: 'User' },
  'export.metaCreated': { zh: '创建时间：{time}', en: 'Created: {time}' },
  'export.metaUpdated': { zh: '更新时间：{time}', en: 'Updated: {time}' },
  'export.metaMode': { zh: '模式：{mode}', en: 'Mode: {mode}' },
  'export.usageHeader': { zh: '用量：', en: 'Usage:' },
  'export.noMessages': { zh: '没有可导出的消息', en: 'No messages to export' },
  'ipc.skillBuiltinCannotDelete': {
    zh: '内置 SKILL 不能删除：{id}',
    en: 'Built-in SKILL cannot be deleted: {id}'
  },
  'terminal.defaultTitle': { zh: '终端', en: 'Terminal' },
  'dialog.backupFilterName': { zh: 'Nexus 备份', en: 'Nexus backup' },
  'session.defaultTitle': { zh: '新会话', en: 'New Session' },
  'ipc.pluginEntryMissing': {
    zh: '插件入口文件不存在：{entry}',
    en: 'Plugin entry file not found: {entry}'
  },
  'ipc.pluginEntryInvalid': {
    zh: '插件入口路径不合法：{entry}',
    en: 'Invalid plugin entry path: {entry}'
  },
  'ipc.pluginEntryNotFile': {
    zh: '插件入口不是文件：{entry}',
    en: 'Plugin entry is not a file: {entry}'
  },
  'ipc.pluginFolderInvalid': {
    zh: '请选择一个有效的插件文件夹',
    en: 'Please choose a valid plugin folder'
  },
  'ipc.pluginMissingManifest': {
    zh: '所选文件夹不是插件目录：缺少 plugin.json',
    en: 'The selected folder is not a plugin directory: plugin.json is missing'
  },
  'ipc.pluginManifestSyntax': {
    zh: 'plugin.json 格式错误，请检查 JSON 语法',
    en: 'plugin.json is malformed; check the JSON syntax'
  },
  'ipc.pluginManifestFields': {
    zh: 'plugin.json 缺少或错误的字段：{fields}',
    en: 'plugin.json has missing or invalid fields: {fields}'
  },
  'ipc.pluginEngineMismatch': {
    zh: '插件要求 Nexus {engines}，当前宿主版本 {host}',
    en: 'Plugin requires Nexus {engines}; current host version is {host}'
  },
  'ipc.pluginAlreadyInstalled': {
    zh: '该插件已经安装，请直接点击重新扫描',
    en: 'This plugin is already installed; click rescan instead'
  },
  'ipc.pluginCopyFailed': {
    zh: '复制插件文件失败，请检查目录权限和磁盘空间',
    en: 'Failed to copy plugin files; check directory permissions and disk space'
  },
  'ipc.pluginActivateTimeout': {
    zh: '插件主进程激活超时',
    en: 'Plugin main-process activation timed out'
  },
  'ipc.providerUnauthorized': {
    zh: '认证失败，请检查 API Key',
    en: 'Authentication failed; check the API key'
  },
  'ipc.providerNoModels': {
    zh: '该服务不支持 /models 接口，无法自动获取模型',
    en: 'This service does not support the /models endpoint; cannot list models automatically'
  },
  'ipc.providerRateLimited': {
    zh: '请求过于频繁，请稍后重试',
    en: 'Too many requests; retry later'
  },
  'ipc.providerHttp': {
    zh: '模型服务返回 HTTP {status}',
    en: 'Model service returned HTTP {status}'
  },
  'ipc.providerConnectTimeout': {
    zh: '连接超时，请检查 Base URL 与网络',
    en: 'Connection timed out; check the Base URL and network'
  },
  'ipc.providerUnreachable': {
    zh: '无法连接到模型服务',
    en: 'Could not connect to the model service'
  },
  'ipc.providerInvalidResponse': {
    zh: '模型服务返回了无效 JSON',
    en: 'Model service returned invalid JSON'
  },
  'ipc.knowledgeSourceDeleted': { zh: '本地文件已删除', en: 'Local file deleted' },
  'ipc.knowledgeUnnamedSource': { zh: '未命名来源', en: 'Unnamed source' },
  'ipc.knowledgeNotFile': { zh: '{name}：不是文件', en: '{name}: not a file' },
  'ipc.knowledgeFileTooLarge': { zh: '{name}：文件过大', en: '{name}: file too large' },
  'ipc.knowledgeBinaryUnsupported': {
    zh: '{name}：不支持的二进制类型',
    en: '{name}: unsupported binary type'
  },
  'ipc.knowledgeNoText': { zh: '{name}：没有可提取的文本', en: '{name}: no extractable text' },
  'ipc.knowledgeReadFailed': { zh: '读取失败', en: 'Failed to read' },
  'ipc.knowledgeTooManyFiles': {
    zh: '导入文件数超过 {max} 个，已停止',
    en: 'Too many files to import (over {max}); stopped'
  },
  'ipc.knowledgeDirTooLarge': {
    zh: '目录总大小超过上限，已停止',
    en: 'Total directory size exceeds the limit; stopped'
  },
  // save_ppt 的默认封面标题与结尾语（模型未提供时由宿主注入）
  'doc.pptDefaultTitle': { zh: '演示文稿', en: 'Presentation' },
  'doc.pptDefaultClosing': { zh: '谢谢观看', en: 'Thank you' },
  // IPC 面向用户的错误文案；模板占位符保留 {name} 形式
  'ipc.invalidDataLocation': { zh: '不支持的数据目录', en: 'Unsupported data location' },
  'ipc.pathNotFound': { zh: '路径不存在', en: 'Path not found' },
  'ipc.invalidPath': { zh: '路径不合法', en: 'Invalid path' },
  'ipc.onlyHttpLinks': {
    zh: '仅支持打开 HTTP/HTTPS 或 mailto 链接',
    en: 'Only HTTP/HTTPS or mailto links can be opened'
  },
  'ipc.windowNotFound': { zh: '窗口不存在', en: 'Window not found' },
  'ipc.sessionIdInvalid': { zh: '会话 id 不合法', en: 'Invalid session id' },
  'ipc.sessionNotFound': { zh: '会话不存在', en: 'Session not found' },
  'ipc.sessionNotFoundId': { zh: '会话不存在：{id}', en: 'Session not found: {id}' },
  'ipc.sessionSearchQueryInvalid': { zh: '搜索关键词不合法', en: 'Invalid search keyword' },
  'ipc.sessionSearchFailed': { zh: '搜索失败', en: 'Search failed' },
  'ipc.sessionListFailed': { zh: '读取会话失败', en: 'Failed to load sessions' },
  'ipc.sessionCreateInvalid': { zh: '会话参数不合法', en: 'Invalid session input' },
  'ipc.sessionCreateFailed': { zh: '创建会话失败', en: 'Failed to create session' },
  'ipc.sessionRenameInvalid': { zh: '会话名称不合法', en: 'Invalid session name' },
  'ipc.sessionRenameFailed': { zh: '重命名失败', en: 'Rename failed' },
  'ipc.sessionBusyWithRun': {
    zh: '会话有运行中的 Run：{id}',
    en: 'Session has a running run: {id}'
  },
  'ipc.sessionAlreadyRunningRun': {
    zh: '会话已有运行中的 Run：{id}',
    en: 'Session already has a running run: {id}'
  },
  'ipc.sessionNotRunning': {
    zh: '会话没有运行中的任务',
    en: 'The session has no running task'
  },
  'ipc.sessionClearFailed': { zh: '清除会话失败', en: 'Failed to clear sessions' },
  'ipc.sessionPinInvalid': { zh: '置顶参数不合法', en: 'Invalid pin input' },
  'ipc.sessionPinFailed': { zh: '更新置顶失败', en: 'Failed to update pin' },
  'ipc.sessionModelInvalid': { zh: '会话模型参数不合法', en: 'Invalid session model input' },
  'ipc.sessionModelFailed': { zh: '更新会话模型失败', en: 'Failed to update session model' },
  'ipc.sessionModeInvalid': { zh: '会话模式参数不合法', en: 'Invalid session mode input' },
  'ipc.sessionModeFailed': { zh: '更新会话模式失败', en: 'Failed to update session mode' },
  'ipc.sessionApprovalPolicyInvalid': {
    zh: '审批策略参数不合法',
    en: 'Invalid approval policy input'
  },
  'ipc.sessionWorkspaceRequired': {
    zh: '工作区信任模式需要先选择工作区',
    en: 'Workspace trust mode requires selecting a workspace first'
  },
  'ipc.sessionApprovalPolicyFailed': {
    zh: '更新审批策略失败',
    en: 'Failed to update approval policy'
  },
  'ipc.sessionAddRootsInvalid': { zh: '工作区路径不合法', en: 'Invalid workspace path' },
  'ipc.sessionRemoveRootInvalid': {
    zh: '工作区授权参数不合法',
    en: 'Invalid workspace authorization input'
  },
  'ipc.sessionAddRootFailed': { zh: '添加工作区失败', en: 'Failed to add workspace' },
  'ipc.sessionWorkspaceLocked': {
    zh: '运行进行中，不能更改或移除工作区，请先停止本次运行',
    en: 'Cannot change or remove the workspace while a run is active; stop the run first'
  },
  'ipc.sessionExportInvalid': { zh: '导出参数不合法', en: 'Invalid export input' },
  'ipc.sessionExportFailed': { zh: '导出会话失败', en: 'Failed to export session' },
  'ipc.sessionRemoveFailed': { zh: '删除会话失败', en: 'Failed to delete session' },
  'ipc.sessionEventsFailed': { zh: '读取会话事件失败', en: 'Failed to load session events' },
  'ipc.sessionMessageNotFound': {
    zh: '要修改的消息不存在',
    en: 'The message to edit does not exist'
  },
  'ipc.sessionRetryMessageNotFound': {
    zh: '找不到可重试的用户消息',
    en: 'No user message available to retry'
  },
  'ipc.sessionMessageNotUser': { zh: '只能编辑用户消息', en: 'Only user messages can be edited' },
  'ipc.providerListFailed': { zh: '读取配置失败', en: 'Failed to load configuration' },
  'ipc.providerInvalidInput': { zh: 'Provider 配置不合法', en: 'Invalid provider configuration' },
  'ipc.providerSaveFailed': { zh: '保存配置失败', en: 'Failed to save configuration' },
  'ipc.providerTestInvalid': { zh: '连接测试参数不合法', en: 'Invalid connection test input' },
  'ipc.providerNotFound': { zh: 'Provider 不存在：{id}', en: 'Provider not found: {id}' },
  'ipc.providerApiKeyRequired': {
    zh: '连接测试需要 API Key',
    en: 'An API key is required for the connection test'
  },
  'ipc.providerTestFailed': { zh: '连接测试失败', en: 'Connection test failed' },
  'ipc.providerIdInvalid': { zh: 'Provider id 不合法', en: 'Invalid provider id' },
  'ipc.providerRemoveFailed': { zh: '删除配置失败', en: 'Failed to delete configuration' },
  'ipc.providerDisabled': { zh: 'Provider 已停用：{id}', en: 'Provider is disabled: {id}' },
  'ipc.providerModelNotFound': {
    zh: '对话模型不存在：{id}',
    en: 'Chat model not found: {id}'
  },
  'ipc.agentRunInvalid': { zh: 'Agent 运行参数不合法', en: 'Invalid agent run input' },
  'ipc.agentEditAndRegenerateConflict': {
    zh: '不能同时编辑和重新生成',
    en: 'Cannot edit and regenerate at the same time'
  },
  'ipc.agentRunFailed': { zh: 'Agent 运行失败', en: 'Agent run failed' },
  'ipc.agentStartFailed': { zh: 'Agent 启动失败', en: 'Failed to start the agent' },
  'ipc.agentRunIdInvalid': { zh: 'runId 不合法', en: 'Invalid runId' },
  'ipc.agentCancelDenied': {
    zh: '不能取消其他窗口发起的 Run',
    en: 'Cannot cancel a run started by another window'
  },
  'ipc.agentSessionIdInvalid': { zh: '会话 ID 不合法', en: 'Invalid session ID' },
  'ipc.agentNotRunning': { zh: '会话没有运行中的 Run', en: 'The session has no running run' },
  'ipc.agentAnswerInvalid': { zh: '回答参数不合法', en: 'Invalid answer input' },
  'ipc.agentApprovalInvalid': { zh: '审批参数不合法', en: 'Invalid approval input' },
  'ipc.filesInvalidInput': { zh: '文件参数不合法', en: 'Invalid file input' },
  'ipc.fileNotFound': { zh: '文件不存在', en: 'File not found' },
  'ipc.fileSaveFailed': { zh: '保存文件失败', en: 'Failed to save file' },
  'ipc.filePreviewInvalidInput': { zh: '文件预览参数不合法', en: 'Invalid file preview input' },
  'ipc.fileReadFailed': { zh: '读取输出文件失败', en: 'Failed to read output file' },
  'ipc.artifactInvalidInput': { zh: '产物参数不合法', en: 'Invalid artifact input' },
  'ipc.artifactNotFound': { zh: '产物不存在或不可读取', en: 'Artifact not found or unreadable' },
  'ipc.artifactSaveFailed': { zh: '保存产物失败', en: 'Failed to save artifact' },
  'ipc.attachmentInvalidInput': { zh: '附件参数不合法', en: 'Invalid attachment input' },
  'ipc.attachmentLimitReached': {
    zh: '会话附件数量已达上限',
    en: 'Session attachment limit reached'
  },
  'ipc.attachmentTooLarge': { zh: '附件超过 50MB', en: 'Attachment exceeds 50MB' },
  'ipc.attachmentContentInvalid': { zh: '附件内容不合法', en: 'Invalid attachment content' },
  'ipc.attachmentContentEmpty': { zh: '附件内容为空', en: 'Attachment content is empty' },
  'ipc.attachmentSaveFailed': { zh: '保存附件失败', en: 'Failed to save attachment' },
  'ipc.attachmentNotFound': { zh: '附件不存在', en: 'Attachment not found' },
  'ipc.attachmentNotImage': { zh: '附件不是图片', en: 'Attachment is not an image' },
  'ipc.attachmentPreviewTooLarge': {
    zh: '图片过大，无法预览',
    en: 'Image is too large to preview'
  },
  'ipc.attachmentReadFailed': { zh: '读取附件失败', en: 'Failed to read attachment' },
  'ipc.attachmentRemoveFailed': { zh: '移除附件失败', en: 'Failed to remove attachment' },
  'ipc.checkpointInvalidInput': { zh: '检查点参数不合法', en: 'Invalid checkpoint input' },
  'ipc.checkpointDiffFailed': { zh: '读取检查点 diff 失败', en: 'Failed to read checkpoint diff' },
  'ipc.checkpointFileMissing': {
    zh: '文件不存在或已被移动',
    en: 'File does not exist or has been moved'
  },
  'ipc.checkpointPathDenied': {
    zh: '文件不在会话授权范围内',
    en: 'File is outside the session authorization scope'
  },
  'ipc.checkpointOpenFailed': { zh: '打开文件失败', en: 'Failed to open file' },
  'ipc.checkpointRestoreFailed': { zh: '恢复检查点失败', en: 'Failed to restore checkpoint' },
  'ipc.memoryReadFailed': { zh: '读取记忆失败', en: 'Failed to load memories' },
  'ipc.memoryInvalidInput': { zh: '记忆参数不合法', en: 'Invalid memory input' },
  'ipc.memoryCreateFailed': { zh: '创建记忆失败', en: 'Failed to create memory' },
  'ipc.memoryNotFound': { zh: '记忆不存在', en: 'Memory not found' },
  'ipc.memoryUpdateFailed': { zh: '更新记忆失败', en: 'Failed to update memory' },
  'ipc.memorySettingsReadFailed': {
    zh: '读取记忆设置失败',
    en: 'Failed to load memory settings'
  },
  'ipc.memorySettingsInvalidInput': {
    zh: '记忆设置参数不合法',
    en: 'Invalid memory settings input'
  },
  'ipc.memorySettingsWriteFailed': {
    zh: '保存记忆设置失败',
    en: 'Failed to save memory settings'
  },
  'ipc.memoryRebuildFailed': { zh: '重建记忆索引失败', en: 'Failed to rebuild memory index' },
  'ipc.memoryDeleteFailed': { zh: '删除记忆失败', en: 'Failed to delete memory' },
  'ipc.mcpStatusFailed': { zh: '读取 MCP 状态失败', en: 'Failed to load MCP status' },
  'ipc.mcpReadFailed': { zh: '读取 MCP 配置失败', en: 'Failed to load MCP configuration' },
  'ipc.mcpJsonInvalid': { zh: 'MCP JSON 不合法', en: 'Invalid MCP JSON' },
  'ipc.mcpTestFailed': { zh: 'MCP 测试失败', en: 'MCP test failed' },
  'ipc.mcpSaveFailed': { zh: '保存 MCP 配置失败', en: 'Failed to save MCP configuration' },
  'ipc.pluginInvalidInput': { zh: '插件参数不合法', en: 'Invalid plugin input' },
  'ipc.pluginImportFailed': { zh: '导入插件失败', en: 'Failed to import plugin' },
  'ipc.pluginWorkspaceInvalid': {
    zh: '插件工作区参数不合法',
    en: 'Invalid plugin workspace input'
  },
  'ipc.pluginWorkspaceReadDenied': {
    zh: '缺少工作区读取权限',
    en: 'Missing workspace read permission'
  },
  'ipc.pluginPathDenied': {
    zh: '路径不在会话工作区内',
    en: 'Path is outside the session workspace'
  },
  'ipc.pluginFileTooLarge': { zh: '文件超过 1MB 上限', en: 'File exceeds the 1MB limit' },
  'ipc.pluginReadFileFailed': { zh: '读取文件失败', en: 'Failed to read file' },
  'ipc.pluginReadDirFailed': { zh: '读取目录失败', en: 'Failed to read directory' },
  'ipc.pluginStorageInvalid': { zh: '插件存储参数不合法', en: 'Invalid plugin storage input' },
  'ipc.pluginStoragePermissionDenied': {
    zh: '缺少 storage 权限',
    en: 'Missing storage permission'
  },
  'ipc.pluginNetworkInvalid': { zh: '网络请求参数不合法', en: 'Invalid network request input' },
  'ipc.pluginNetworkFailed': { zh: '网络请求失败', en: 'Network request failed' },
  'ipc.pluginSecretInvalid': { zh: '密钥参数不合法', en: 'Invalid secret input' },
  'ipc.pluginSecretPermissionDenied': { zh: '缺少 secrets 权限', en: 'Missing secrets permission' },
  'ipc.pluginSecretFailed': { zh: '保存密钥失败', en: 'Failed to save secret' },
  'ipc.pluginIdInvalid': { zh: '插件 id 不合法', en: 'Invalid plugin id' },
  'ipc.pluginSettingsInvalid': { zh: '插件设置参数不合法', en: 'Invalid plugin settings input' },
  'ipc.pluginSettingsFailed': { zh: '保存插件设置失败', en: 'Failed to save plugin settings' },
  'ipc.pluginUninstallFailed': { zh: '卸载插件失败', en: 'Failed to uninstall plugin' },
  'ipc.pluginLogInvalid': { zh: '插件日志参数不合法', en: 'Invalid plugin log input' },
  'ipc.pluginNotifyInvalid': { zh: '插件通知参数不合法', en: 'Invalid plugin notification input' },
  'ipc.pluginReportErrorInvalid': {
    zh: '插件错误参数不合法',
    en: 'Invalid plugin error input'
  },
  'ipc.settingsReadFailed': { zh: '读取设置失败', en: 'Failed to load settings' },
  'ipc.settingsAutoLaunchInvalid': { zh: '开机自启参数不合法', en: 'Invalid auto-launch input' },
  'ipc.settingsWriteFailed': { zh: '保存设置失败', en: 'Failed to save settings' },
  'ipc.settingsReadShortcutsFailed': {
    zh: '读取快捷键设置失败',
    en: 'Failed to load shortcut settings'
  },
  'ipc.settingsShortcutsInvalid': { zh: '快捷键设置不合法', en: 'Invalid shortcut settings' },
  'ipc.settingsSaveShortcutsFailed': {
    zh: '保存快捷键设置失败',
    en: 'Failed to save shortcut settings'
  },
  'ipc.settingsReadLanguageFailed': { zh: '读取语言失败', en: 'Failed to load language' },
  'ipc.settingsLanguageInvalid': { zh: '语言参数不合法', en: 'Invalid language input' },
  'ipc.settingsSaveLanguageFailed': { zh: '保存语言失败', en: 'Failed to save language' },
  'ipc.settingsReadInputHistoryFailed': {
    zh: '读取输入历史失败',
    en: 'Failed to load input history'
  },
  'ipc.settingsInputHistoryInvalid': {
    zh: '输入历史参数不合法',
    en: 'Invalid input history'
  },
  'ipc.settingsSaveInputHistoryFailed': {
    zh: '保存输入历史失败',
    en: 'Failed to save input history'
  },
  'ipc.settingsReadNotificationFailed': {
    zh: '读取通知设置失败',
    en: 'Failed to load notification settings'
  },
  'ipc.settingsNotificationBadgeInvalid': {
    zh: '通知角标参数不合法',
    en: 'Invalid notification badge input'
  },
  'ipc.settingsSaveNotificationFailed': {
    zh: '保存通知设置失败',
    en: 'Failed to save notification settings'
  },
  'ipc.settingsReadImageFailed': {
    zh: '读取图像模型配置失败',
    en: 'Failed to load image model configuration'
  },
  'ipc.settingsImageInvalid': { zh: '图像模型配置不合法', en: 'Invalid image model configuration' },
  'ipc.settingsSaveImageFailed': {
    zh: '保存图像模型配置失败',
    en: 'Failed to save image model configuration'
  },
  'ipc.settingsReadSearchFailed': {
    zh: '读取搜索配置失败',
    en: 'Failed to load search configuration'
  },
  'ipc.settingsSearchInvalid': { zh: '搜索配置不合法', en: 'Invalid search configuration' },
  'ipc.settingsSaveSearchFailed': {
    zh: '保存搜索配置失败',
    en: 'Failed to save search configuration'
  },
  'ipc.settingsReadSkinFailed': { zh: '读取皮肤设置失败', en: 'Failed to load skin settings' },
  'ipc.settingsSkinInvalid': { zh: '皮肤参数不合法', en: 'Invalid skin input' },
  'ipc.settingsSaveSkinFailed': { zh: '保存皮肤设置失败', en: 'Failed to save skin settings' },
  'ipc.settingsReadStartupFailed': {
    zh: '读取启动动画设置失败',
    en: 'Failed to load startup animation settings'
  },
  'ipc.settingsStartupInvalid': { zh: '启动动画参数不合法', en: 'Invalid startup animation input' },
  'ipc.settingsSaveStartupFailed': {
    zh: '保存启动动画设置失败',
    en: 'Failed to save startup animation settings'
  },
  'ipc.updateCheckFailed': { zh: '检查更新失败', en: 'Failed to check for updates' },
  'ipc.updateSettingsReadFailed': {
    zh: '读取更新设置失败',
    en: 'Failed to load update settings'
  },
  'ipc.updateSettingsWriteFailed': {
    zh: '保存更新设置失败',
    en: 'Failed to save update settings'
  },
  'ipc.updateSettingsInvalid': { zh: '更新设置参数不合法', en: 'Invalid update settings input' },
  'ipc.authLoginFailed': { zh: '发起登录失败', en: 'Failed to start sign-in' },
  'ipc.authLogoutFailed': { zh: '退出登录失败', en: 'Failed to sign out' },
  'ipc.authStateFailed': { zh: '读取登录状态失败', en: 'Failed to load sign-in state' },
  'ipc.backupBusyExport': {
    zh: '有运行中的任务，暂不能导出数据',
    en: 'A task is running; cannot export data yet'
  },
  'ipc.backupBusyImport': {
    zh: '有运行中的任务，暂不能导入数据',
    en: 'A task is running; cannot import data yet'
  },
  'ipc.backupExportFailed': { zh: '导出数据失败', en: 'Failed to export data' },
  'ipc.backupImportFailed': { zh: '导入数据失败', en: 'Failed to import data' },
  'ipc.backupStatusFailed': { zh: '读取备份状态失败', en: 'Failed to load backup status' },
  'ipc.cacheInfoFailed': { zh: '读取缓存失败', en: 'Failed to load cache info' },
  'ipc.cacheInvalidTarget': { zh: '缓存清理参数不合法', en: 'Invalid cache clear input' },
  'ipc.cacheBusy': {
    zh: '有运行中的任务，暂不能清理缓存',
    en: 'A task is running; cannot clear cache yet'
  },
  'ipc.cacheClearFailed': { zh: '清理缓存失败', en: 'Failed to clear cache' },
  'ipc.skillsListFailed': { zh: '读取 Skill 失败', en: 'Failed to load skills' },
  'ipc.skillImportFailed': { zh: '导入 Skill 失败', en: 'Failed to import skill' },
  'ipc.skillIdInvalid': { zh: 'Skill id 不合法', en: 'Invalid skill id' },
  'ipc.skillDeleteFailed': { zh: '删除 Skill 失败', en: 'Failed to delete skill' },
  'ipc.skillNameInvalid': { zh: 'Skill 名称不合法', en: 'Invalid skill name' },
  'ipc.skillNotFound': { zh: 'Skill 不存在：{name}', en: 'Skill not found: {name}' },
  'ipc.themeInvalidSource': { zh: '无效的主题来源', en: 'Invalid theme source' },
  'ipc.themePersistFailed': { zh: '主题设置保存失败', en: 'Failed to save theme settings' },
  'ipc.usageInvalidInput': { zh: '用量查询参数不合法', en: 'Invalid usage query input' },
  'ipc.usageStatsFailed': { zh: '读取用量统计失败', en: 'Failed to load usage statistics' },
  'ipc.terminalInvalidInput': { zh: '终端参数不合法', en: 'Invalid terminal input' },
  'ipc.terminalInvalidCwd': {
    zh: '终端目录不存在或不是目录',
    en: 'Terminal directory does not exist or is not a directory'
  },
  'ipc.terminalCwdMissing': { zh: '终端目录不存在', en: 'Terminal directory does not exist' },
  'ipc.terminalCreateFailed': { zh: '创建终端失败', en: 'Failed to create terminal' },
  'ipc.terminalAccessDenied': { zh: '无权访问该终端', en: 'No permission to access this terminal' },
  'ipc.terminalTitleInvalid': { zh: '终端标题不合法', en: 'Invalid terminal title' },
  'ipc.terminalModifyDenied': { zh: '无权修改该终端', en: 'No permission to modify this terminal' },
  'ipc.terminalOrderInvalid': { zh: '终端顺序不合法', en: 'Invalid terminal order' },
  'ipc.terminalAccessInvalid': { zh: '终端访问参数不合法', en: 'Invalid terminal access input' },
  'ipc.terminalSettingsInvalid': { zh: '终端设置不合法', en: 'Invalid terminal settings' },
  'ipc.terminalShellPathMissing': { zh: 'Shell 路径不存在', en: 'Shell path does not exist' },
  'ipc.terminalAiShellPathMissing': {
    zh: 'AI Shell 路径不存在',
    en: 'AI shell path does not exist'
  },
  'ipc.terminalSettingsFailed': { zh: '保存终端设置失败', en: 'Failed to save terminal settings' },
  'ipc.terminalClipboardInvalid': { zh: '剪贴板内容不合法', en: 'Invalid clipboard content' },
  'ipc.terminalStatusFailed': { zh: '读取终端状态失败', en: 'Failed to read terminal status' },
  'ipc.terminalInputInvalid': { zh: '终端输入不合法', en: 'Invalid terminal input' },
  'ipc.terminalOperationDenied': {
    zh: '无权操作该终端',
    en: 'No permission to operate this terminal'
  },
  'ipc.terminalWriteFailed': { zh: '写入终端失败', en: 'Failed to write to terminal' },
  'ipc.terminalSizeInvalid': { zh: '终端尺寸不合法', en: 'Invalid terminal size' },
  'ipc.terminalResizeFailed': { zh: '调整终端尺寸失败', en: 'Failed to resize terminal' },
  'ipc.terminalCloseFailed': { zh: '关闭终端失败', en: 'Failed to close terminal' },
  'ipc.knowledgeListFailed': { zh: '读取知识库失败', en: 'Failed to load knowledge base' },
  'ipc.knowledgeImportFailed': { zh: '导入知识库失败', en: 'Failed to import into knowledge base' },
  'ipc.knowledgeScanFailed': { zh: '扫描知识库目录失败', en: 'Failed to scan knowledge directory' },
  'ipc.knowledgeDirImportInvalid': {
    zh: '知识库目录导入参数不合法',
    en: 'Invalid knowledge directory import input'
  },
  'ipc.knowledgeScanExpired': {
    zh: '知识库目录确认已过期，请重新选择',
    en: 'The knowledge directory confirmation expired; please select again'
  },
  'ipc.knowledgeImportDirFailed': {
    zh: '导入知识库目录失败',
    en: 'Failed to import knowledge directory'
  },
  'ipc.knowledgeSourceIdInvalid': {
    zh: '知识库来源 ID 不合法',
    en: 'Invalid knowledge source ID'
  },
  'ipc.knowledgeRemoveFailed': {
    zh: '删除知识库来源失败',
    en: 'Failed to delete knowledge source'
  },
  'ipc.knowledgeNotFound': { zh: '知识库来源不存在', en: 'Knowledge source not found' },
  'ipc.knowledgeReindexFailed': {
    zh: '重新解析知识库来源失败',
    en: 'Failed to re-index knowledge source'
  },
  'ipc.workspaceSearchInvalid': { zh: '文件搜索参数不合法', en: 'Invalid file search input' },
  'ipc.workspaceSearchFailed': { zh: '搜索文件失败', en: 'Failed to search files' },
  'ipc.workspaceImageInvalid': { zh: '图片预览参数不合法', en: 'Invalid image preview input' },
  'ipc.workspaceImageAbsolutePathRequired': {
    zh: '图片路径必须是绝对路径',
    en: 'Image path must be absolute'
  },
  'ipc.workspaceImagePathDenied': {
    zh: '图片不在授权目录内',
    en: 'Image is outside the authorized directories'
  },
  'ipc.workspaceSensitivePathDenied': {
    zh: '不能预览敏感路径',
    en: 'Sensitive paths cannot be previewed'
  },
  'ipc.workspaceNotImage': {
    zh: '文件不是支持的图片类型',
    en: 'File is not a supported image type'
  },
  'ipc.workspaceNotFile': { zh: '路径不是文件', en: 'Path is not a file' },
  'ipc.workspaceImageTooLarge': { zh: '图片超过 8MB', en: 'Image exceeds 8MB' },
  'ipc.workspaceImageReadFailed': { zh: '读取图片失败', en: 'Failed to read image' },
  'ipc.workspaceAuthorizationInvalid': {
    zh: '目录授权参数不合法',
    en: 'Invalid directory authorization input'
  },
  'ipc.workspaceAuthorizationExpired': {
    zh: '目录授权请求已失效',
    en: 'Directory authorization request has expired'
  },
  'ipc.workspaceChooseRootInvalid': { zh: '工作区参数不合法', en: 'Invalid workspace input' },
  'ipc.workspaceChooseFailed': { zh: '选择工作区失败', en: 'Failed to choose workspace' }
};

let current: AppLanguage = 'zh-CN';

/** 设置主进程当前语言；启动与语言切换时调用 */
export const setMainLanguage = (language: AppLanguage): void => {
  current = language;
};

/**
 * 读取主进程用户可见文案；缺失 key 时回退 key 本身。
 * 支持 `{name}` 占位符替换。
 */
export const mt = (key: string, params?: Record<string, string | number>): string => {
  const entry = dict[key];
  if (!entry) return key;
  let text = current === 'en-US' ? entry.en : entry.zh;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
};
