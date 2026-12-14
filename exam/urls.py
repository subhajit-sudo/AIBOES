from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("api/session/", views.session, name="session"),
    path("api/auth/login/", views.login, name="login"),
    path("api/auth/register/", views.register, name="register"),
    path("api/auth/logout/", views.logout, name="logout"),
    path("api/auth/password-reset/", views.password_reset_request, name="password_reset_request"),
    path("api/auth/password-reset/confirm/", views.password_reset_confirm, name="password_reset_confirm"),
    path("api/profile/", views.profile, name="profile"),
    path("api/security/", views.security_center, name="security_center"),
    path("api/workspace-settings/", views.workspace_settings, name="workspace_settings"),
    path("api/dashboard/", views.dashboard, name="dashboard"),
    path("api/exams/", views.exams, name="exams"),
    path("api/exams/<str:exam_id>/", views.exam_detail, name="exam_detail"),
    path("api/exams/<str:exam_id>/start/", views.start_exam, name="start_exam"),
    path("api/exams/<str:exam_id>/submit/", views.submit_exam, name="submit_exam"),
    path("api/students/", views.students, name="students"),
    path("api/students/<str:student_id>/", views.student_detail, name="student_detail"),
    path("api/faculty/", views.faculty, name="faculty"),
    path("api/admins/", views.create_admin, name="create_admin"),
    path("api/faculty/<str:faculty_id>/", views.faculty_detail, name="faculty_detail"),
    path("api/results/", views.results, name="results"),
    path("api/results/<str:result_id>/", views.result_detail, name="result_detail"),
    path("api/analytics/", views.analytics, name="analytics"),
    path("api/performance/", views.performance, name="performance"),
    path("api/proctor/alerts/", views.proctor_alert, name="proctor_alert"),
    path("api/proctor/sessions/<str:exam_id>/<str:student_id>/resume/", views.resume_proctor_session, name="resume_proctor_session"),
]
