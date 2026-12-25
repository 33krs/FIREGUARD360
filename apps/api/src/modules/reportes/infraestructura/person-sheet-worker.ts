// Runs in a thread of its own: pdfmake builds a document without letting go.
import { drawPersonSheet } from "./person-sheet-document";
import { answerFromThread } from "./render-in-thread";

answerFromThread(drawPersonSheet);
