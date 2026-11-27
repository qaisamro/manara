<?php

return [
    'required' => 'حقل :attribute مطلوب.',
    'required_if' => 'حقل :attribute مطلوب في هذه الحالة.',
    'required_with' => 'حقل :attribute مطلوب عند إرسال الحقول المرتبطة.',
    'required_without' => 'أدخل :attribute عند غياب الحقل البديل.',
    'present' => 'أرسل حقل :attribute.',
    'string' => 'يجب أن يكون :attribute نصًا.',
    'array' => 'يجب أن يكون :attribute قائمة.',
    'integer' => 'يجب أن يكون :attribute عددًا صحيحًا.',
    'boolean' => 'قيمة :attribute غير صالحة.',
    'email' => 'أدخل بريدًا إلكترونيًا صالحًا.',
    'in' => 'القيمة المختارة لحقل :attribute غير صالحة.',
    'distinct' => 'يتضمن :attribute قيمة مكررة.',
    'unique' => 'قيمة :attribute مستخدمة بالفعل.',
    'file' => 'اختر ملفًا صالحًا.',
    'mimetypes' => 'نوع الملف غير مدعوم. اختر PDF أو TXT.',
    'uploaded' => 'تعذّر رفع الملف.',
    'uuid' => 'معرّف :attribute غير صالح.',
    'min' => [
        'array' => 'أدخل :min عناصر على الأقل في :attribute.',
        'numeric' => 'الحد الأدنى لحقل :attribute هو :min.',
        'string' => 'الحد الأدنى لحقل :attribute هو :min أحرف.',
    ],
    'max' => [
        'array' => 'الحد الأقصى لحقل :attribute هو :max عناصر.',
        'numeric' => 'الحد الأقصى لحقل :attribute هو :max.',
        'string' => 'الحد الأقصى لحقل :attribute هو :max أحرف.',
        'file' => 'حجم الملف يتجاوز :max كيلوبايت.',
    ],
    'attributes' => [
        'title' => 'العنوان', 'text' => 'النص', 'topic' => 'الموضوع', 'email' => 'البريد الإلكتروني',
        'password' => 'كلمة المرور', 'description' => 'الوصف', 'query' => 'السؤال', 'attempt' => 'المحاولة',
        'reason' => 'سبب الرفض', 'minutes' => 'المدة', 'students' => 'الطلاب', 'counts' => 'توزيع الأسئلة',
        'grades' => 'الدرجات', 'level' => 'المستوى', 'status' => 'الحالة', 'option' => 'الخيار',
    ],
];

