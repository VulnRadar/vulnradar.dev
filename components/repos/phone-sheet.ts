/**
 * Turns a shell DialogContent into a bottom sheet below 640px (owner ledger
 * 6k9 and 6k34: in-page pickers and result dialogs are sheets on a phone).
 *
 * The positioner around every dialog is a centred flex box with 1rem of
 * padding, so the panel is pushed to its bottom edge, widened by that padding
 * on both sides (a negative margin takes the room back) and squared off at the
 * bottom. From sm up none of these apply and the dialog is the centred panel
 * it always was. The footer is already full-width and stacked on a phone
 * (DialogFooter), and the body scrolls inside the 85dvh cap.
 */
export const PHONE_SHEET_PANEL =
  "max-sm:-mb-4 max-sm:w-[calc(100%+2rem)] max-sm:max-w-none max-sm:self-end max-sm:rounded-b-none max-sm:max-h-[85dvh]";
