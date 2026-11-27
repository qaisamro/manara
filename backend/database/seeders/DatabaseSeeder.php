<?php

namespace Database\Seeders;

use App\Http\Controllers\Manara;
use App\Models\StudyPack;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

final class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        if (DB::table('courses')->exists()) {
            return;
        }
        DB::transaction(function () {
            $accounts = ['admin' => 'مدير العرض', 'teacher' => 'مدرّس العرض'];
            for ($i = 1; $i <= 5; $i++) {
                $accounts['student'.$i] = 'طالب تجريبي '.$i;
            }
            foreach ($accounts as $alias => $name) {
                $role = str_starts_with($alias, 'student') ? 'student' : $alias;
                $users[$alias] = User::forceCreate(['name' => $name, 'email' => $alias.'@manara.test', 'password' => Hash::make('ManaraDemo2026!'), 'role' => $role]);
            }
            $course = DB::table('courses')->insertGetId(['title' => 'أساسيات SQL وقواعد البيانات', 'description' => 'مساق تجريبي حول الاستعلام والربط والتجميع.', 'teacher_id' => $users['teacher']->id]);
            foreach ($users as $user) {
                if ($user->role === 'student') {
                    DB::table('enrollments')->insert(['course_id' => $course, 'user_id' => $user->id]);
                }
            }
            $topics = json_decode(file_get_contents(database_path('demo/sql.json')), true, 512, JSON_THROW_ON_ERROR);
            $counts = [];
            foreach ($topics as $topic => $facts) {
                $parsed = array_map(fn ($fact) => explode('|', $fact, 2), $facts);
                $page = implode(' ', array_column($parsed, 1));
                $material = DB::table('materials')->insertGetId(['course_id' => $course, 'title' => 'دليل '.$topic, 'topic' => $topic, 'pages' => json_encode([$page], JSON_THROW_ON_ERROR), 'fingerprint' => hash('sha256', $page), 'created_at' => now(), 'updated_at' => now()]);
                $chunk = DB::table('chunks')->insertGetId(['material_id' => $material, 'page' => 1, 'text' => $page]);
                $cards = [];
                $practice = [];
                foreach ($parsed as $index => [$term,$sentence]) {
                    $cloze = str_replace($term, '____', $sentence);
                    $cards[] = ['front' => $term, 'back' => $sentence, 'quote' => $sentence, 'chunk_id' => $chunk];
                    if ($index === 0) {
                        $practice[] = ['text' => $cloze, 'answer' => $term, 'options' => array_slice(array_column($parsed, 0), 0, 4), 'explanation' => $sentence];

                        continue;
                    }
                    foreach (['فهم', 'تطبيق', 'تحليل'] as $level) {
                        $options = array_slice(array_values(array_diff(array_column($parsed, 0), [$term])), 0, 3);
                        $prompt = match ($level) {
                            'فهم' => 'أكمل العبارة: '.$cloze,
                            'تطبيق' => 'أنت تكتب استعلامًا يحقق الوظيفة التالية. اختر الكلمة المناسبة: '.$cloze,
                            'تحليل' => 'يراجع زميلك هذا الوصف. اشرح كيف تختار المصطلح الذي يحققه: '.$cloze,
                        };
                        DB::table('questions')->insert(['chunk_id' => $chunk, 'topic' => $topic, 'level' => $level, 'kind' => $level === 'تحليل' ? 'open' : 'mcq', 'text' => $prompt,
                            'objective' => 'ربط سلوك الاستعلام بالكلمة المناسبة', 'answer' => $level === 'تحليل' ? $sentence : $term, 'options' => json_encode($level === 'تحليل' ? [] : [$term, ...$options], JSON_THROW_ON_ERROR), 'explanation' => $sentence,
                            'misconception' => 'اختيار أمر يؤدي وظيفة مختلفة.', 'quote' => $sentence, 'status' => 'approved', 'ai_generated' => false, 'demo' => true]);
                    }
                }
                foreach (array_slice($parsed, 0, 2) as [$term,$sentence]) {
                    DB::table('questions')->insert(['chunk_id' => $chunk, 'topic' => $topic, 'level' => 'فهم', 'kind' => 'true_false', 'text' => 'صح أم خطأ: '.$sentence,
                        'objective' => 'تمييز وظيفة '.$term, 'answer' => 'صح', 'options' => json_encode(['صح', 'خطأ'], JSON_THROW_ON_ERROR), 'explanation' => $sentence, 'misconception' => 'الخلط بين وظائف الأوامر.',
                        'quote' => $sentence, 'status' => 'approved', 'ai_generated' => false, 'demo' => true]);
                }
                StudyPack::record($course, $material, [
                    'title' => 'مراجعة '.$topic,
                    'summary' => $page,
                    'cards' => $cards,
                    'terms' => array_column($parsed, 0),
                    'practice' => $practice,
                ], true);
                $counts[$topic] = ['فهم' => 2, 'تطبيق' => 2, 'تحليل' => 1];
            }
            $request = Request::create('/', 'POST', ['title' => 'اختبار SQL التجريبي', 'minutes' => 30, 'seconds_per_question' => 30, 'points' => 2, 'students' => 5, 'counts' => $counts]);
            $request->setUserResolver(fn () => $users['teacher']);
            app(Manara::class)->createExam($request,$course);
        });
    }
}
