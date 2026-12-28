// One conversation is shown in ONE place: when it is open in the main chat area and the app window has focus,
// its mini window / bubble must not exist. When the app is in the background a bubble may still appear.
export const shouldShowPopup = ({ openedInMain, appFocused }: { openedInMain: boolean; appFocused: boolean }) =>
  !(openedInMain && appFocused);
