<?php

use App\Http\Controllers\Management;
use App\Http\Controllers\Manara;
use App\Http\Controllers\OralExam;
use App\Services\FollowUp;
use Illuminate\Support\Facades\Route;

Route::pattern('item', '[0-9]+');

Route::post('/login', [Manara::class, 'login'])->middleware([\App\Http\Middleware\PreventCaching::class, 'throttle:8,1,login']);
Route::middleware([\App\Http\Middleware\PreventCaching::class, 'auth:sanctum', 'throttle:90,1,api'])->group(function () {
    Route::match(['get', 'patch'], '/admin/competition', \App\Http\Controllers\Competition::class);
    Route::match(['get', 'patch'], '/admin/settings', [\App\Http\Controllers\AiManagement::class, 'settings']);
    Route::get('/admin/ai/catalog', [\App\Http\Controllers\AiManagement::class,'catalog'])->middleware('throttle:10,1,ai-catalog');
    Route::post('/admin/ai/probe',[\App\Http\Controllers\AiManagement::class,'probe'])->middleware('throttle:5,1,ai-probe');
    Route::post('/admin/ai/embeddings',[\App\Http\Controllers\AiManagement::class,'probeEmbeddings'])->middleware('throttle:5,1,ai-probe');
    Route::delete('/admin/ai/cache',[\App\Http\Controllers\AiManagement::class,'resetCache']);
    Route::match(['get', 'post'], '/admin/users', [Management::class, 'users']);
    Route::patch('/admin/users/{item}', [Management::class, 'editUser'])->whereNumber('item');
    Route::delete('/admin/users/{item}', [Management::class, 'deleteUser'])->whereNumber('item');
    Route::match(['get', 'post'], '/admin/courses', [Management::class, 'courses']);
    Route::patch('/admin/courses/{item}', [Management::class, 'editCourse'])->whereNumber('item');
    Route::delete('/admin/courses/{item}', [Management::class, 'deleteCourse'])->whereNumber('item');
    Route::get('/me', [Manara::class, 'me']);
    Route::get('/materials/library', [Manara::class, 'materialLibrary']);
    Route::put('/me/onboarding', [Manara::class, 'saveOnboarding']);
    Route::post('/logout', [Manara::class, 'logout']);
    Route::prefix('courses/{course}')->whereNumber('course')->group(function () {
        Route::get('/', [Manara::class, 'course']);
        Route::patch('/', [Management::class, 'editCourse']);
        Route::post('/materials', [Manara::class, 'material']);
        Route::get('/materials/{item}/download', [Manara::class, 'downloadMaterial']);
        Route::get('/materials/{item}', [Manara::class, 'viewMaterial']);
        Route::get('/generation-plan', [\App\Http\Controllers\Generation::class, 'plan']);
        Route::post('/materials/{item}/generation', [\App\Http\Controllers\Generation::class,'start'])->middleware('throttle:30,1,generation');
        Route::post('/materials/{item}/generation/{run}/process', [\App\Http\Controllers\Generation::class, 'process'])->whereNumber('run');
        Route::match(['get','delete'],'/materials/{item}/generation/{run}',[\App\Http\Controllers\Generation::class,'status'])->whereNumber('run');
        Route::patch('/materials/{item}', [Manara::class, 'editMaterial']);
        Route::delete('/materials/{item}', [Manara::class, 'deleteMaterial']);
        Route::post('/materials/{item}/generate', [Manara::class, 'generate'])->middleware('throttle:5,1,generation');
        Route::post('/questions/review', [Manara::class, 'reviewBatch']);
        Route::patch('/questions/{item}', [Manara::class, 'review']);
        Route::delete('/questions/{item}', [Manara::class, 'deleteQuestion']);
        Route::get('/communication', [\App\Http\Controllers\CourseCommunication::class, 'index']);
        Route::post('/communication', [\App\Http\Controllers\CourseCommunication::class, 'create']);
        Route::post('/communication/{item}/replies', [\App\Http\Controllers\CourseCommunication::class, 'reply']);
        Route::post('/communication/{item}/submission', [\App\Http\Controllers\CourseCommunication::class, 'submit']);
        Route::get('/communication/{item}/attachment', [\App\Http\Controllers\CourseCommunication::class, 'attachment']);
        Route::patch('/submissions/{item}', [\App\Http\Controllers\CourseCommunication::class, 'grade']);
        Route::get('/submissions/{item}/attachment', [\App\Http\Controllers\CourseCommunication::class, 'submissionAttachment']);
        Route::get('/mastery', [Manara::class, 'mastery']);
        Route::get('/offline-study', [Manara::class, 'offlineStudy']);
        Route::get('/chat/threads', [Manara::class, 'chatThreads']);
        Route::put('/chat/threads/{thread}', [Manara::class, 'saveChatThread']);
        Route::delete('/chat/threads/{thread}', [Manara::class, 'deleteChatThread']);
        Route::post('/chat/stream', [Manara::class, 'streamChat'])->middleware('throttle:20,1,chat');
        Route::post('/chat/stop', [Manara::class, 'stopChat']);
        Route::get('/chat', [Manara::class, 'chatHistory']);
        Route::post('/chat', [Manara::class, 'chat'])->middleware('throttle:20,1,chat');
        Route::post('/exams/preview', [Manara::class, 'previewExam']);
        Route::post('/exams/generate', [Manara::class, 'generateExam'])->middleware('throttle:30,1,exam-generation');
        Route::post('/exams', [Manara::class, 'createExam']);
        Route::get('/exams/availability', [Manara::class, 'examAvailability']);
        Route::get('/exams/{item}/analytics', [Manara::class, 'analytics']);
        Route::get('/exams/{item}/timer', [Manara::class, 'examTimerStatus']);
        Route::post('/exams/{item}/start', [Manara::class, 'startExam']);
        Route::post('/exams/{item}/unschedule', [Manara::class, 'unscheduleExam']);
        Route::post('/exams/{item}/stop', [Manara::class, 'stopExam']);
        Route::post('/exams/{item}/extend', [Manara::class, 'extendExamTime']);
        Route::get('/exams/{item}/results', [Management::class, 'results']);
        Route::post('/results/{item}/follow-up', FollowUp::class);
        Route::patch('/results/{item}', [Management::class, 'release']);
        Route::match(['get', 'patch'], '/exams/{item}/oral-settings', [OralExam::class, 'settings']);
        Route::get('/exams/{item}/oral-report', [OralExam::class, 'report']);
        Route::patch('/exams/{item}/oral-report/{response}', [OralExam::class, 'review'])->whereNumber('response');
        Route::post('/versions/{item}/oral', [OralExam::class, 'student']);
        Route::post('/versions/{item}/oral-grade', [OralExam::class, 'gradeStudentAnswer'])->middleware('throttle:25,1,oral-grade');
        Route::match(['get', 'patch'], '/exams/{item}/review', [\App\Http\Controllers\ExamReview::class, 'teacher']);
        Route::get('/versions/{item}/review', [\App\Http\Controllers\ExamReview::class, 'student']);
        Route::post('/versions/{item}/attempt', [Manara::class, 'attempt']);
        Route::patch('/packs/{item}', [Manara::class, 'publishPack']);
        Route::get('/packs/{item}', [Manara::class, 'pack']);
        Route::post('/packs/{item}/progress', [Manara::class, 'progress']);
    });
});




