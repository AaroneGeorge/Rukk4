import { zeroHash } from 'viem';
import { namehash, type Cheque } from '@sdk/index';
import { AGENTS } from '../repoData';
import { short } from './format';

const agentByNode = new Map(AGENTS.map((a) => [namehash(a.name), a.name]));

export function drawerLabel(c: Cheque): string {
  if (c.drawerNode === zeroHash) return short(c.writer);
  return agentByNode.get(c.drawerNode) ?? `agent ${short(c.drawerNode, 8, 4)}`;
}
