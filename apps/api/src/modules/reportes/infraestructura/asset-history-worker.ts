// Runs in a thread of its own: pdfmake builds a document without letting go.
import { drawAssetHistory } from "./asset-history-document";
import { answerFromThread } from "./render-in-thread";

answerFromThread(drawAssetHistory);
