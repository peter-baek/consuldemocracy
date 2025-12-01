# CONSUL DEMOCRACY on Mina Protocol

완전 탈중앙화 시민 참여 플랫폼 - Mina Protocol 기반

```
 ██████╗ ██████╗ ███╗   ██╗███████╗██╗   ██╗██╗
██╔════╝██╔═══██╗████╗  ██║██╔════╝██║   ██║██║
██║     ██║   ██║██╔██╗ ██║███████╗██║   ██║██║
██║     ██║   ██║██║╚██╗██║╚════██║██║   ██║██║
╚██████╗╚██████╔╝██║ ╚████║███████║╚██████╔╝███████╗
 ╚═════╝ ╚═════╝ ╚═╝  ╚═══╝╚══════╝ ╚═════╝ ╚══════╝
          on Mina Protocol - Zero Knowledge Democracy
```

## 개요

CONSUL DEMOCRACY on Mina는 영지식 증명(Zero Knowledge Proofs)을 활용한 완전 탈중앙화 시민 참여 플랫폼입니다.

### 핵심 특징

- **완전 익명 투표**: 누가 무엇에 투표했는지 알 수 없지만, 결과는 검증 가능
- **zkID**: 실명 없이 시민 자격 증명 (나이, 거주지 등)
- **조작 불가능**: 블록체인에 영구 기록
- **22KB 블록체인**: 모바일에서도 풀노드 운영 가능
- **프라이버시 보장**: 개인정보 없이 자격만 증명

## 아키텍처

```
┌─────────────────────────────────────────────────────────────┐
│                     Frontend (Next.js)                       │
│              Auro Wallet + o1js + React                     │
└─────────────────────────────┬───────────────────────────────┘
                              │
┌─────────────────────────────┼───────────────────────────────┐
│                      zkApp Layer                             │
├──────────┬──────────┬───────┴────┬──────────┬───────────────┤
│  zkID    │  zkVote  │ zkProposal │ zkBudget │ zkLegislation │
│  신원    │  투표    │   제안     │   예산   │    입법       │
└──────────┴──────────┴────────────┴──────────┴───────────────┘
                              │
┌─────────────────────────────┼───────────────────────────────┐
│                    Mina Blockchain                           │
│              22KB | ZK-Native | Recursive Proofs            │
└─────────────────────────────────────────────────────────────┘
```

## 모듈 설명

### zkID - 영지식 신원 시스템
- 시민 등록 (Oracle 검증)
- 나이 증명 (실제 나이 비공개)
- 거주지 증명 (실제 주소 비공개)
- 자격 증명 (검증 수준)

### zkVote - 익명 투표 시스템
- 완전 익명 투표
- Nullifier 기반 중복 방지
- 재귀 증명으로 대규모 집계
- 다양한 투표 유형 지원

### zkProposal - 시민 제안 시스템
- 익명 제안 생성
- 익명 지지/반대
- 임계값 자동 상태 전환
- 마일스톤 추적

### zkBudget - 참여형 예산 시스템
- 예산 투자 제안
- 다중 제안 배분 투표
- 단계별 진행
- 실현 가능성 평가

### zkLegislation - 협력적 입법 시스템
- 법안 초안 버전 관리
- 익명 주석
- 단계별 투표
- 최종 승인 프로세스

## 빠른 시작

### 필수 조건
- Node.js 20+
- npm 9+

### 설치

```bash
# 저장소 클론
cd mina-zkapp

# 의존성 설치
npm install

# 계약 빌드
npm run contracts:build

# 테스트 실행
npm run contracts:test
```

### 로컬 개발

```bash
# 프론트엔드 개발 서버
npm run frontend:dev

# 계약 빌드 (watch mode)
npm run contracts:build -- --watch
```

### 배포

```bash
# 로컬 테스트넷
npx ts-node scripts/deploy.ts local

# Devnet
DEPLOYER_PRIVATE_KEY=<key> npx ts-node scripts/deploy.ts devnet

# Mainnet
DEPLOYER_PRIVATE_KEY=<key> npx ts-node scripts/deploy.ts mainnet
```

## 프로젝트 구조

```
mina-zkapp/
├── contracts/              # zkApp 스마트 컨트랙트
│   └── src/
│       ├── lib/           # 공통 라이브러리
│       │   ├── constants.ts
│       │   ├── types.ts
│       │   └── merkle.ts
│       ├── zkid/          # 신원 시스템
│       ├── zkvote/        # 투표 시스템
│       ├── zkproposal/    # 제안 시스템
│       ├── zkbudget/      # 예산 시스템
│       └── zklegislation/ # 입법 시스템
│
├── frontend/              # Next.js 프론트엔드
│   └── src/
│       ├── app/          # 페이지
│       ├── components/   # React 컴포넌트
│       └── lib/          # 유틸리티
│
├── indexer/              # 이벤트 인덱서
└── scripts/              # 배포 스크립트
```

## 기술 스택

| 레이어 | 기술 |
|--------|------|
| **Blockchain** | Mina Protocol |
| **Smart Contract** | o1js (TypeScript) |
| **ZK Framework** | Kimchi (zk-SNARKs) |
| **Frontend** | Next.js 14, React, TailwindCSS |
| **Wallet** | Auro Wallet |
| **State** | Zustand |
| **Storage** | IPFS (off-chain) |

## 보안 고려사항

### 비밀 값 관리
- `secret`은 절대 서버로 전송되지 않음
- 로컬 스토리지에 암호화하여 저장
- 사용자가 직접 백업 책임

### Nullifier 시스템
- 중복 투표/지지 완전 방지
- 투표자 신원 추적 불가능
- 투표 사실 자체는 증명 가능

### Oracle 신뢰
- 초기 신원 확인에만 Oracle 사용
- 이후 모든 증명은 self-sovereign
- Oracle 다중화 가능

## 기여하기

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 라이선스

AGPL-3.0 License - see [LICENSE](LICENSE) file for details.

## 감사의 글

- [CONSUL DEMOCRACY](https://consuldemocracy.org/) - 원본 시민 참여 플랫폼
- [Mina Protocol](https://minaprotocol.com/) - 22KB 블록체인
- [O(1) Labs](https://o1labs.org/) - o1js 프레임워크

---

**CONSUL DEMOCRACY on Mina** - 신뢰 없는 민주주의의 시작
