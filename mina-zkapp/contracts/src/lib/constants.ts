import { Field, UInt64 } from 'o1js';

/**
 * CONSUL Democracy on Mina - Constants
 * 시스템 전역 상수 정의
 */

// Merkle Tree Heights
export const CITIZEN_TREE_HEIGHT = 20; // 1,048,576 citizens max
export const NULLIFIER_TREE_HEIGHT = 20;
export const PROPOSAL_TREE_HEIGHT = 16; // 65,536 proposals max
export const VOTE_TREE_HEIGHT = 20;
export const BUDGET_TREE_HEIGHT = 16;

// Status Codes
export const STATUS = {
  PENDING: Field(0),
  ACTIVE: Field(1),
  PASSED: Field(2),
  REJECTED: Field(3),
  CLOSED: Field(4),
  CANCELLED: Field(5),
} as const;

// Vote Types
export const VOTE_TYPE = {
  YES_NO: Field(0),
  MULTIPLE_CHOICE: Field(1),
  RANKED_CHOICE: Field(2),
  APPROVAL: Field(3),
  WEIGHTED: Field(4),
} as const;

// Citizen Verification Levels
export const VERIFICATION_LEVEL = {
  NONE: Field(0),
  EMAIL: Field(1),
  PHONE: Field(2),
  SOCIAL: Field(3),
  GOVERNMENT: Field(4),
} as const;

// Time Constants (in milliseconds)
export const TIME = {
  ONE_HOUR: UInt64.from(3600000),
  ONE_DAY: UInt64.from(86400000),
  ONE_WEEK: UInt64.from(604800000),
  ONE_MONTH: UInt64.from(2592000000),
} as const;

// Thresholds
export const THRESHOLDS = {
  MIN_PROPOSAL_SUPPORT: UInt64.from(100), // 최소 100명 지지
  PROPOSAL_PASS_PERCENTAGE: Field(50), // 50% 이상 찬성
  BUDGET_QUORUM: UInt64.from(1000), // 예산 투표 최소 참여
} as const;
