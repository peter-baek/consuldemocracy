/**
 * ====================================================
 * CONSUL DEMOCRACY on Mina Protocol
 * ====================================================
 *
 * 완전 탈중앙화 시민 참여 플랫폼
 *
 * 모듈:
 * - zkID: 영지식 신원 시스템
 * - zkVote: 익명 투표 시스템
 * - zkProposal: 시민 제안 시스템
 * - zkBudget: 참여형 예산 시스템
 * - zkLegislation: 협력적 입법 시스템
 *
 * ====================================================
 */

// Library
export * from './lib/index.js';

// zkID - Identity System
export * from './zkid/index.js';

// zkVote - Voting System
export * from './zkvote/index.js';

// zkProposal - Proposal System
export * from './zkproposal/index.js';

// zkBudget - Participatory Budget System
export * from './zkbudget/index.js';

// zkLegislation - Collaborative Legislation System
export * from './zklegislation/index.js';

// Version
export const VERSION = '1.0.0';
export const PROTOCOL = 'Mina';
