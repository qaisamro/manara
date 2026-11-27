<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

final class PublicCourseCatalogSeeder extends Seeder
{
    public function run(): void
    {
        $teacher = User::where(['email' => 'teacher@manara.test', 'role' => 'teacher'])->firstOrFail();
        $students = User::where('role', 'student')->whereIn('email', array_map(
            fn ($id) => "student$id@manara.test",
            range(1, 5),
        ))->pluck('id');
        $catalog = json_decode(file_get_contents(database_path('demo/production-course-catalog.json')), true, 512, JSON_THROW_ON_ERROR);

        DB::transaction(function () use ($catalog, $teacher, $students) {
            foreach ($catalog as $row) {
                $title = $row['title'];
                $id = DB::table('courses')->where('title', $title)->where('teacher_id', $teacher->id)->value('id');
                if ($id === null) {
                    $id = DB::table('courses')->insertGetId([
                        'title' => $title, 'description' => 'مساق من دليل منارة العام', 'teacher_id' => $teacher->id,
                    ]);
                }
                foreach ($students as $student) {
                    DB::table('enrollments')->insertOrIgnore(['course_id' => $id, 'user_id' => $student]);
                }
            }
        });
    }
}
