/**
 * IPC 注册入口：按域聚合 handler，主进程启动时调用一次。
 */

import { registerAgentIpc } from './agent';
import { registerAttachmentsIpc } from './attachments';
import { registerArtifactIpc } from './artifact';
import { registerAuthIpc } from './auth';
import { registerCheckpointIpc } from './checkpoint';
import { registerFilesIpc } from './files';
import { registerWindowIpc } from './window';
import { registerAppIpc } from './app';
import { registerPluginIpc } from './plugin';
import { registerSkillsIpc } from './skills';
import { registerKnowledgeIpc } from './knowledge';
import { registerMcpIpc } from './mcp';
import { registerMemoryIpc } from './memory';
import { registerProviderIpc } from './provider';
import { registerSessionIpc } from './session';
import { registerSettingsIpc } from './settings';
import { registerTerminalIpc } from './terminal';
import { registerUsageIpc } from './usage';
import { registerThemeIpc } from './theme';
import { registerUpdateIpc } from './update';
import { registerWorkspaceIpc } from './workspace';

/**
 * 注册全部主进程 IPC；后续按域在此追加。
 */
export const registerIpcHandlers = (): void => {
  registerAgentIpc();
  registerAttachmentsIpc();
  registerArtifactIpc();
  registerAuthIpc();
  registerCheckpointIpc();
  registerFilesIpc();
  registerWindowIpc();
  registerAppIpc();
  registerProviderIpc();
  registerPluginIpc();
  registerSkillsIpc();
  registerKnowledgeIpc();
  registerMcpIpc();
  registerMemoryIpc();
  registerSessionIpc();
  registerSettingsIpc();
  registerTerminalIpc();
  registerUpdateIpc();
  registerUsageIpc();
  registerThemeIpc();
  registerWorkspaceIpc();
};
