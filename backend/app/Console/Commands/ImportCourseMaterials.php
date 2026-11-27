<?php

namespace App\Console\Commands;

use App\Services\Learning;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Throwable;
use ZipArchive;

final class ImportCourseMaterials extends Command
{
    protected $signature = 'manara:import-course-materials {archive} {--teacher= : Teacher ID for new courses}';

    protected $description = 'Import course folders, PowerPoint attachments and their extracted slide text';

    public function handle(): int
    {
        $archive = new ZipArchive;
        if ($archive->open($this->argument('archive'), ZipArchive::RDONLY) !== true) {
            $this->error('Cannot open course archive.');
            return self::FAILURE;
        }

        try {
            $manifest = $archive->getFromName('manifest.json', 10_000_000);
            $items = $manifest === false ? [] : json_decode($manifest, true, 512, JSON_THROW_ON_ERROR);
            if (! is_array($items) || ! $items) {
                throw new RuntimeException('The archive has no course materials.');
            }

            $teachers = DB::table('users')->where('role', 'teacher');
            $teacher = $this->option('teacher');
            if ($teacher === null && $teachers->count() === 1) {
                $teacher = $teachers->value('id');
            }
            $teacher = $teacher !== null && $teachers->where('id', $teacher)->exists() ? $teacher : null;

            foreach ($items as $item) {
                $this->import($archive, $item, $teacher);
            }
        } catch (Throwable $error) {
            $this->error($error->getMessage());
            return self::FAILURE;
        } finally {
            $archive->close();
        }

        return self::SUCCESS;
    }

    private function import(ZipArchive $archive, array $item, int|string|null $teacher): void
    {
        $courseTitle = $item['course'];
        $filename = $item['filename'];
        if (! preg_match('/^[\p{L}\p{N} _-]{1,150}$/u', $courseTitle)
            || ! preg_match('/^[\p{L}\p{N} _.()-]{1,210}\.pptx?$/iu', $filename)) {
            throw new RuntimeException('Invalid course or attachment name.');
        }

        $entry = $courseTitle.'/'.$filename;
        $info = $archive->statName($entry);
        $pages = $item['pages'];
        $chunks = Learning::chunks($pages);
        if (! $info || $info['size'] < 1 || $info['size'] > 8_388_608 || ! $chunks) {
            throw new RuntimeException("Missing attachment or slide text: $entry");
        }

        $contents = $archive->getFromName($entry);
        if ($contents === false || hash('sha256', $contents) !== $item['sha256']) {
            throw new RuntimeException("Invalid attachment checksum: $entry");
        }

        $paths = [];
        $disk = Storage::disk('local');
        try {
            DB::transaction(function () use ($disk, $courseTitle, $teacher, $filename, $item, $pages, $chunks, $contents, &$paths) {
                $existing = DB::table('courses')->where('title', $courseTitle)->lockForUpdate()->pluck('id');
                if ($existing->count() > 1 || ($existing->isEmpty() && ! $teacher)) {
                    throw new RuntimeException("Choose a valid --teacher for new courses and ensure course titles are unique: $courseTitle");
                }
                $course = $existing->first() ?? DB::table('courses')->insertGetId([
                    'title' => $courseTitle, 'description' => $courseTitle, 'teacher_id' => $teacher,
                ]);

                $fingerprint = hash('sha256', Learning::normalize(implode(' ', $pages)));
                $material = DB::table('materials')->where(['course_id' => $course, 'original_name' => $filename])->first();
                if ($material && $material->fingerprint !== $fingerprint) {
                    throw new RuntimeException("A different attachment already uses the name $courseTitle/$filename");
                }
                $id = $material->id ?? DB::table('materials')->insertGetId([
                    'course_id' => $course, 'title' => $filename,
                    'topic' => mb_substr(Learning::normalize($item['topic']) ?: $item['title'], 0, 80),
                    'pages' => json_encode($pages, JSON_THROW_ON_ERROR), 'original_name' => $filename,
                    'fingerprint' => $fingerprint, 'created_at' => now(), 'updated_at' => now(),
                ]);
                if (! $material) {
                    foreach (array_chunk($chunks, 100) as $batch) {
                        DB::table('chunks')->insert(array_map(fn ($chunk) => [
                            'material_id' => $id, 'page' => $chunk['page'],
                            'text' => $chunk['text'], 'section' => $chunk['section'] ?? null,
                        ], $batch));
                    }
                }
                $path = "course-materials/$id/original";
                if ($disk->exists($path)) {
                    if (hash('sha256', (string) $disk->get($path)) !== $item['sha256']) {
                        throw new RuntimeException("A different original exists for $courseTitle/$filename");
                    }
                } else {
                    $paths[] = $path;
                    if (! $disk->put($path, $contents)) {
                        throw new RuntimeException("Cannot save the original for $courseTitle/$filename");
                    }
                }
            });
        } catch (Throwable $error) {
            $disk->delete($paths);
            throw $error;
        }
        $this->info("$entry (".count($pages).' slides)');
    }
}
