# Manual test: Japanese IME in the record form

The e2e test `apps/web/e2e/record-form.spec.ts` ("Japanese IME") simulates a composition
through the Chromium DevTools protocol. A real IME (Microsoft IME, Google 日本語入力, macOS
Japanese input) behaves slightly differently, so run this check by hand before a release and
after changing the record form, the rich text editor or the TipTap packages.

## Setup

1. `docker compose up -d`, `npm run db:migrate`, `npm run db:seed`, `npm run dev`.
2. Sign in at http://localhost:3000/ja/login as `admin@example.co.jp` / `demo1234`.
3. Setup → Object Manager: create a test object (Deployed) with a **Text Area (Rich)** field,
   a **Text** field and a **Text Area (Long)** field, all on the page layout.
4. Turn the Japanese IME on (Windows: 半角/全角 key).

## Steps

Run each step in Chrome and Edge (and Safari on macOS when available).

| #   | Do                                                                                                                        | Expected                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | Open the object's tab, click **新規**. In 名前 type `とうきょう`, press Space to convert to 東京, press Enter to confirm. | 東京 appears once. The Enter that confirms the conversion does **not** save the form.               |
| 2   | In the Text field, type `かぶしきがいしゃ`, convert with Space, cycle candidates with Space, confirm with Enter.          | Only the chosen candidate remains; no duplicated or lost characters.                                |
| 3   | In the rich text editor type `にほんご`, convert, confirm with Enter.                                                     | 日本語 appears once; the confirming Enter does not create an empty paragraph.                       |
| 4   | Press Enter again in the editor, type `かじょうがき`, convert. Click 箇条書き.                                            | A bullet list item with the converted text.                                                         |
| 5   | Select a word in the editor, click 太字 / 斜体, then type more Japanese text with the IME.                                | Formatting applies; composition is not interrupted (the candidate window stays where the caret is). |
| 6   | While a word is still being composed (underlined), click another field.                                                   | The composed text is committed once; nothing is duplicated.                                         |
| 7   | In the Long text area type two lines of Japanese with Shift+Enter / Enter.                                                | Lines are kept as typed.                                                                            |
| 8   | In a Number field type `１２，０００` with the IME in full-width mode, then leave the field.                              | The value becomes `12000`.                                                                          |
| 9   | Click **保存**, then open the record again with **編集**.                                                                 | All Japanese text is shown exactly as typed; the rich text keeps its formatting.                    |
| 10  | Click **キャンセル** without changing anything.                                                                           | The dialog closes without asking to discard changes.                                                |

## Header search box

| #   | Do                                                         | Expected                                                    |
| --- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| 1   | Type `さくら` in the header search box without confirming. | No results are loaded while the text is underlined.         |
| 2   | Press Enter to confirm the conversion.                     | The page does not change; the dropdown opens with the hits. |
| 3   | Press Enter again.                                         | The results page opens.                                     |

Record the browser, OS and IME used for each run in the pull request.
