# Plan 2 후속 과제 (다음 계획으로 넘기는 항목)

Plan 2(라인업) 최종 리뷰와 작업별 리뷰에서 나온 항목 중 이번 브랜치에서 고치지 않은 것들. 다음 계획을 쓸 때 입력으로 쓴다.

## 다음 기능 (사용자 결정 완료)
- **게스트 추가 + 묶기**: 참석자 화면 [＋ 게스트 추가]("임시" → "게스트"), "누구랑 같이 왔나요?" 선택. 묶기는 게스트↔멤버, 멤버끼리 모두 가능, 3명 이상 가능. 지킬 규칙은 **같은 팀**뿐(추첨에서 강제). 라인업 화면에서 직접 옮기는 건 자유(경고·막기 없음). 묶음이 한 팀 인원보다 크면 묶는 순간 막는다.

## Plan 3 시작 전에 먼저
- "추첨됨" 정의 하나로: SQL `is_game_drawn(game)` + TS 헬퍼. 지금은 excluded_at을 거르는 곳(publish_game, updateGameSettings, commitDraw, attend·draw·lineup 페이지)과 안 거르는 곳(assert_not_drawn, update_game_settings.v_drawn, settings 페이지, 홈 카드)이 섞여 있다(제외 기능이 없어 지금은 결과가 같음).
- 사유 코드 → 한국어 문구 공용 맵(`reasonCopy`). addAttendees `invalid_player`가 "잠시 후 다시 시도"로 나오고, LineupEditor·DrawBoard·AttendancePicker에서 not_authenticated/not_member가 일반 실패 문구로 나온다.

## Plan 3 (현장 변경·보기 링크)
- 인원 줄일 때 바꿔 넣은 GK가 벤치로 갈 수 있음(reflowSlots가 side_order 앞 k명만 남김) → `pos === "GK"` 우선 유지.
- 스냅샷 key(`A3`)가 다시 추첨하면 다른 사람을 가리킴 → "나는 누구?"가 key를 저장하면 안 됨(계약에 명시).
- 이름 고유성 한 방향만: 팀원 이름 변경·등록 때 기존 임시 참석자 이름과 비교하지 않음.
- SaveBadge 오류 상태가 live region 밖(스크린리더 미안내).
- copyPrevious가 제외된 참석자 행도 보냄 → 제외 기능 넣을 때 처리.
- 연속 편집 중 되돌리기가 더 새 op를 덮어쓸 수 있음(IndexedDB 큐 설계 때 다시).
- 복사·추가 실패 때 SaveBadge가 "저장됨"으로 보임.
- 같은 대진 동시 addMatch(LWW로 수용), addMatch의 draft_rev 추가 조회.
- LineupEditor resync에서 ref 쓰기가 render 중에 일어남(무해하지만 render 순수성 위반).
- 오래된 저장 실패 토스트 문구 "잠시 후 다시 시도해주세요"가 자동 새로고침과 안 맞음.
- [전체 해제] 실패 되돌리기 시 행 순서가 바뀜(외관만). [지난 참석자로]도 remove_attendees 일괄 호출로.
- update_game_settings에 필드 인원 하한 없음. create_game p_pairs 30 상한 없음(서버 액션이 계산하므로 위험 낮음).
- 보기 화면: 토큰 모양 사전 검사, publishGame `published_rev ?? 0` 폴백 뒤 refresh 없음.
- DrawBoard drawKey resync 미초기화, 추첨 후 참석 화면 CTA가 여전히 "팀 추첨하기"(→ "추첨 결과 보기"), commitDraw ±1 균형 미강제.
- 홈에 최근 경기 1개만 보임 → 다음 주 경기를 미리 만들면 이번 주 경기가 홈에서 사라짐. 경기 목록 필요.
- 테스트 보강: attendees/placements member·outsider RLS 읽기, parse_slots authenticated 직접 호출, datetime 단위, e2e 날짜 하드코딩, swapAcross 없는 id.
- Sheet Tab 포커스 트랩, PageSkeleton·Toast 둘 다 role=status, getUser 중복 호출, NAME_MAX·normalize 중복.

## 출시 전 실기기 확인 (추가분)
- 터치 드래그와 경기장 위 페이지 스크롤(iOS Safari, 카카오톡 인앱).
- Activity로 보존된 폼 재진입(라인업 짜기·설정 두 번 저장).
- 보기 화면 [다시 열기](router.refresh)가 RPC를 다시 부르는지.
