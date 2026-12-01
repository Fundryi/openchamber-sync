export const draft = { link: '', name: '' };

export const leaveAdd = (): void => {
  draft.link = '';
};

export const takeLink = (): string => {
  const link = draft.link.trim();
  draft.link = '';
  return link;
};
