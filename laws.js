// 자주 보는 건축 관련 법령 바로가기 (조문 원문은 국가법령정보센터 최신본으로 연결)
// kind: 'law' = 법령, 'admrul' = 행정규칙
export const LAWS = [
  { law: '건축법', no: '제2조', title: '정의', tags: '용어 대지 건축물 층수' },
  { law: '건축법', no: '제11조', title: '건축허가', tags: '허가' },
  { law: '건축법', no: '제14조', title: '건축신고', tags: '신고' },
  { law: '건축법', no: '제21조', title: '착공신고 등', tags: '착공' },
  { law: '건축법', no: '제22조', title: '건축물의 사용승인', tags: '사용승인 준공' },
  { law: '건축법', no: '제24조', title: '건축시공', tags: '시공자 현장관리인' },
  { law: '건축법', no: '제25조', title: '건축물의 공사감리', tags: '감리 감리자 감리보고서' },
  { law: '건축법', no: '제40조', title: '대지의 안전 등', tags: '옹벽 배수 대지' },
  { law: '건축법', no: '제41조', title: '토지 굴착 부분에 대한 조치 등', tags: '굴착 흙막이' },
  { law: '건축법', no: '제42조', title: '대지의 조경', tags: '조경 조경면적' },
  { law: '건축법', no: '제43조', title: '공개 공지 등의 확보', tags: '공개공지' },
  { law: '건축법', no: '제44조', title: '대지와 도로의 관계', tags: '접도 도로' },
  { law: '건축법', no: '제46조', title: '건축선의 지정', tags: '건축선' },
  { law: '건축법', no: '제48조', title: '구조내력 등', tags: '구조 내진' },
  { law: '건축법', no: '제49조', title: '건축물의 피난시설 및 용도제한 등', tags: '피난 계단 복도' },
  { law: '건축법', no: '제50조', title: '건축물의 내화구조와 방화벽', tags: '내화 방화' },
  { law: '건축법', no: '제52조', title: '건축물의 마감재료 등', tags: '마감재 불연 준불연 외벽' },
  { law: '건축법', no: '제53조', title: '지하층', tags: '지하' },
  { law: '건축법', no: '제55조', title: '건축물의 건폐율', tags: '건폐율' },
  { law: '건축법', no: '제56조', title: '건축물의 용적률', tags: '용적률' },
  { law: '건축법', no: '제58조', title: '대지 안의 공지', tags: '이격거리 공지' },
  { law: '건축법', no: '제60조', title: '건축물의 높이 제한', tags: '높이' },
  { law: '건축법', no: '제61조', title: '일조 등의 확보를 위한 건축물의 높이 제한', tags: '일조 정북' },
  { law: '건축법', no: '제83조', title: '옹벽 등의 공작물에의 준용', tags: '옹벽 조경석 공작물 축조신고 높이 2m' },
  { law: '건축법', no: '제84조', title: '면적·높이 및 층수의 산정', tags: '면적 높이 층수 산정' },
  { law: '건축법시행령', no: '제19조', title: '공사감리', tags: '감리 감리자' },
  { law: '건축법시행령', no: '제27조', title: '대지의 조경', tags: '조경' },
  { law: '건축법시행령', no: '제118조', title: '옹벽 등의 공작물에의 준용', tags: '옹벽 조경석 공작물 2m 축조신고' },
  { law: '건축법시행령', no: '제119조', title: '면적 등의 산정방법', tags: '면적 바닥면적 연면적 높이 층수' },
  { law: '주차장법', no: '제19조', title: '부설주차장의 설치·지정', tags: '주차 부설주차장' },
  { law: '건축물의 피난·방화구조 등의 기준에 관한 규칙', no: '', title: '(법령 전체)', tags: '피난 방화 내화 마감재' },
  { law: '건축물의 설비기준 등에 관한 규칙', no: '', title: '(법령 전체)', tags: '설비 환기 승강기' },
  { law: '건축물의 구조기준 등에 관한 규칙', no: '', title: '(법령 전체)', tags: '구조 내진' },
  { law: '건축물 공사감리세부기준', no: '', title: '(행정규칙)', tags: '감리 체크리스트 감리일지', kind: 'admrul' },
  { law: '조경기준', no: '', title: '(행정규칙)', tags: '조경 식재 조경면적', kind: 'admrul' },
];

export function lawUrl(l) {
  if (!l.no) return lawSearchUrl(l.law);
  const base = l.kind === 'admrul' ? 'https://www.law.go.kr/행정규칙/' : 'https://www.law.go.kr/법령/';
  return encodeURI(base + l.law.replace(/\s/g, '') + (l.no ? '/' + l.no : ''));
}
export function lawSearchUrl(q) {
  return 'https://www.law.go.kr/LSW/lsSc.do?menuId=1&query=' + encodeURIComponent(q);
}
