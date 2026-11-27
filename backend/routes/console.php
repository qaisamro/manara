<?php

use App\Services\ExamClock;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('manara:expire-exams', function () {
    $this->info((string) app(ExamClock::class)->expire());
});
Schedule::command('manara:expire-exams')->everyMinute()->withoutOverlapping();
