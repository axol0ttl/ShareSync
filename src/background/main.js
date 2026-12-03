import './assistant';
import { watchForUpdates } from './updates';
import QuizService from "background/quiz/QuizService";
import QuizAgent from "background/quiz/QuizAgent";

new QuizService().init();
new QuizAgent().init();
watchForUpdates();
